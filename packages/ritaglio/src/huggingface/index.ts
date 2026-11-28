import { escapeMarkdown, formatDestination } from '../internal/markdown'
import { asRecord } from '../internal/record'
import { reference, hubReader, jsonObject, validId, HuggingFaceError, type ExtractHuggingFaceOptions } from './hub'
import {
  datasetMetadata,
  modelMetadata,
  nonnegativeInteger,
  strings,
  text,
  type DatasetMetadata,
  type ModelMetadata,
} from './metadata'

export { HuggingFaceError, type HuggingFaceErrorCode, type ExtractHuggingFaceOptions } from './hub'
export type { BaseModel, DatasetMetadata, ModelMetadata, ModelVariant } from './metadata'

export {
  isSafetensorsDtype,
  isGgufFileEncoding,
  safetensorsDtypeSchema,
  ggufFileEncodingSchema,
  type SafetensorsDtype,
  type GgufFileEncoding,
} from './precision'

interface Repository {
  id: string
  canonicalUrl: string
  commit: string
  revisionUrl: string
  tags: string[]
  languages: string[]
  licenses: string[]
  likes?: number
  downloads?: number
  revisionBytes?: number
  usedStorageBytes?: number
  gated?: boolean | string
  cardData: Record<string, unknown>
  card?: { sourceUrl: string; markdown: string }
  markdown: string
}

type RepositoryDetails = { kind: 'model'; model: ModelMetadata } | { kind: 'dataset'; dataset: DatasetMetadata }

export type HuggingFaceExtraction = Repository & RepositoryDetails

function summary(data: RepositoryDetails): string[] {
  if (data.kind === 'dataset') {
    const ds = data.dataset

    return [
      ...ds.tasks,
      ...ds.formats,
      ...ds.sizeCategories,
      ...ds.configurations.map(
        (config) => config.name + (config.splits.length ? ' (' + config.splits.join(', ') + ')' : ''),
      ),
    ].map(escapeMarkdown)
  }

  const m = data.model
  const params = m.parameters
  const quant = [
    ...new Set([m.quantization.method, m.quantization.algorithm, ...m.quantization.tags].filter(Boolean)),
  ].join(', ')

  return [
    ...[m.task, m.library, m.modelType, ...m.architectures].filter((s): s is string => !!s).map(escapeMarkdown),
    ...(quant ? ['Quantization: ' + escapeMarkdown(quant)] : []),
    ...(params.safetensors !== undefined ? ['Safetensors parameters: ' + params.safetensors] : []),
    ...(params.gguf !== undefined ? ['GGUF parameters: ' + params.gguf] : []),
    ...m.baseModels.map(
      (base) =>
        'Base model' +
        (base.relation ? ' (' + escapeMarkdown(base.relation) + ')' : '') +
        ': [' +
        escapeMarkdown(base.id) +
        '](' +
        formatDestination(base.url) +
        ')',
    ),
    ...m.variants.map((v) => escapeMarkdown(v.path) + (v.bytes === undefined ? '' : ' (' + v.bytes + ' bytes)')),
  ]
}

export async function extractHuggingFace(
  input: string,
  options: ExtractHuggingFaceOptions = {},
): Promise<HuggingFaceExtraction> {
  const { kind, id } = reference(input)
  const prefix = kind === 'dataset' ? 'datasets/' : ''
  const api = '/api/' + kind + 's/'
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 20_000)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout

  signal.throwIfAborted()
  const read = hubReader(options, signal)
  // FineWeb alone lists tens of thousands of shards. Its card contains the dataset configurations.
  const query =
    kind === 'model'
      ? 'blobs=true'
      : new URLSearchParams(
          ['sha', 'private', 'gated', 'tags', 'cardData', 'likes', 'downloads', 'usedStorage'].map((field) => [
            'expand',
            field,
          ]),
        ).toString()
  const rev = options.revision

  if (rev !== undefined && (!rev || rev === '.' || rev === '..')) {
    throw new HuggingFaceError('invalid_url', 'Expected a non-empty Hub revision.')
  }

  try {
    const info = jsonObject(await read(api + id + (rev ? '/revision/' + encodeURIComponent(rev) : '') + '?' + query))

    if (info?.private === true) {
      throw new HuggingFaceError('unavailable', 'Expected a public repository.')
    }

    const commit = text(info?.sha)

    if (
      info?.private !== false ||
      !validId(info.id) ||
      !commit ||
      !/^[a-f0-9]{40}$/.test(commit) ||
      (rev && /^[a-f0-9]{40}$/.test(rev) && rev !== commit)
    ) {
      throw new HuggingFaceError('invalid_document', 'Hub metadata does not identify a public repository revision.')
    }

    const repoPath = '/' + prefix + info.id
    const canonicalUrl = 'https://huggingface.co' + repoPath
    const raw = repoPath + '/raw/' + commit + '/'
    const hasConfig =
      kind === 'model' &&
      Array.isArray(info.siblings) &&
      info.siblings.some((file) => asRecord(file)?.rfilename === 'config.json')
    const gated = typeof info.gated === 'boolean' ? info.gated : text(info.gated)
    // Gated repositories can publish a card while restricting the weights and config.
    const readOptional = async (path: string) => {
      try {
        return await read(path, true)
      } catch (error) {
        if (gated && error instanceof HuggingFaceError && error.code === 'access_denied') {
          return undefined
        }

        throw error
      }
    }
    const [cardText, size, config] = await Promise.all([
      readOptional(raw + 'README.md'),
      readOptional(api + info.id + '/treesize/' + commit),
      hasConfig ? readOptional(raw + 'config.json') : undefined,
    ])
    const revisionBytes = nonnegativeInteger(jsonObject(size)?.size)
    const tags = strings(info.tags)
    const cardData = asRecord(info.cardData) ?? {}
    const card =
      cardText === undefined
        ? undefined
        : {
            sourceUrl: canonicalUrl + '/blob/' + commit + '/README.md',
            markdown: cardText.replace(/^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\n)?---[ \t]*(?:\r?\n|$)/, ''),
          }
    const data: RepositoryDetails =
      kind === 'model'
        ? {
            kind,
            model: modelMetadata(info, cardData, tags, jsonObject(config), canonicalUrl + '/blob/' + commit),
          }
        : { kind, dataset: datasetMetadata(cardData, tags) }
    const languages = strings(cardData.language)
    const licenses = strings(cardData.license)
    const details = [
      ...summary(data),
      ...languages.map((s) => 'Language: ' + escapeMarkdown(s)),
      ...licenses.map((s) => 'License: ' + escapeMarkdown(s)),
    ]

    if (revisionBytes !== undefined) {
      details.push('Repository at this revision: ' + revisionBytes + ' bytes')
    }

    const markdown =
      ['# ' + escapeMarkdown(info.id), details.map((line) => '- ' + line).join('\n'), card?.markdown]
        .filter(Boolean)
        .join('\n\n') + '\n'

    return {
      ...data,
      id: info.id,
      canonicalUrl,
      commit,
      revisionUrl: canonicalUrl + '/tree/' + commit,
      revisionBytes,
      usedStorageBytes: nonnegativeInteger(info.usedStorage),
      downloads: nonnegativeInteger(info.downloads),
      likes: nonnegativeInteger(info.likes),
      gated,
      tags,
      languages,
      licenses,
      cardData,
      card,
      markdown,
    }
  } catch (error) {
    if (options.signal?.aborted) {
      throw options.signal.reason
    }

    if (timeout.aborted) {
      throw new HuggingFaceError('timeout', 'Hugging Face exceeded the request deadline.')
    }

    if (error instanceof HuggingFaceError) {
      throw error
    }

    if (error instanceof SyntaxError) {
      throw new HuggingFaceError('invalid_document', 'Invalid Hub JSON document.')
    }

    throw new HuggingFaceError('upstream_failure', 'Could not retrieve the Hub repository.')
  }
}
