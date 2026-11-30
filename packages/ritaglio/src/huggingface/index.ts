import { parseDocument } from 'htmlparser2'
import { escapeMarkdown, formatDestination } from '../internal/markdown'
import { asRecord } from '../internal/record'
import { HuggingFaceError } from './error'
import { CARD_JSON, HUGGING_FACE, hubReader, jsonObject } from './hub'
import { camelCaseKeys } from '../internal/json'
import { runExtraction } from '../internal/request'
import { normalizeAuthorMarkdown, type HtmlRenderer } from '../internal/author-markdown'
import { renderContent } from '../internal/html-markdown/render'
import { credential } from '../internal/options'
import { matchHuggingFaceUrl, validId } from './url'
import {
  datasetMetadata,
  modelMetadata,
  nonnegativeInteger,
  strings,
  text,
  type DatasetMetadata,
  type ModelMetadata,
} from './metadata'

export { HuggingFaceError, HUGGINGFACE_ERROR_CODES, type HuggingFaceErrorCode } from './error'
export type { BaseModel, DatasetMetadata, ModelMetadata, ModelVariant } from './metadata'

export {
  isSafetensorsDtype,
  isGgufFileEncoding,
  safetensorsDtypeSchema,
  ggufFileEncodingSchema,
  type SafetensorsDtype,
  type GgufFileEncoding,
} from './precision'

import type { ExtractionEnvelope } from '../internal/extraction'
import type { CommonOptions } from '../internal/options'

/** Settings for `ritaglio/huggingface`. `ExtractOptions` accepts them under `huggingface`. */
export interface HuggingFaceSettings {
  /** Branch, tag, or commit. Empty, `.`, or `..` throws `invalidOptions`. */
  readonly revision?: string | undefined
}

export interface ExtractHuggingFaceOptions extends CommonOptions, HuggingFaceSettings {}

export interface HuggingFaceCard {
  /** The README file at the commit. */
  sourceUrl: string
  /** The card body without front matter, exactly as the author wrote it. Untrusted: it may contain raw HTML. */
  authorMarkdown: string
}

/** The fields a Hugging Face model or dataset result shares: its commit, tags, licenses, counters, and card. */
export interface HuggingFaceRepository extends ExtractionEnvelope<'huggingface'> {
  id: string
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
  card?: HuggingFaceCard
}

type RepositoryDetails = { repoType: 'model'; model: ModelMetadata } | { repoType: 'dataset'; dataset: DatasetMetadata }

/** A Hugging Face model or dataset. `repoType` tells which metadata it carries. */
export type HuggingFaceExtraction = HuggingFaceRepository & RepositoryDetails

/** Card HTML, such as centered logos and benchmark tables, becomes Markdown images and GFM tables. */
const renderCardHtml: HtmlRenderer = (html, { linkBase, imageBase }) =>
  renderContent(parseDocument(html).children, linkBase, linkBase, '', imageBase)

function summary(data: RepositoryDetails): string[] {
  if (data.repoType === 'dataset') {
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

/**
 * Extracts a public Hugging Face model or dataset card pinned to a revision.
 *
 * @throws {HuggingFaceError} With a code from `HUGGINGFACE_ERROR_CODES`: `invalidUrl` before any request for an
 * unsupported URL, `invalidOptions` for an empty revision, `unavailable` for a private or missing repository, or a
 * shared transport code.
 */
export async function extractHuggingFace(
  input: string,
  options: ExtractHuggingFaceOptions = {},
): Promise<HuggingFaceExtraction> {
  const reference = matchHuggingFaceUrl(input)

  if (!reference) {
    throw new HuggingFaceError('invalidUrl', 'Expected a Hugging Face model or dataset repository URL.')
  }

  const { repoType, id } = reference
  const prefix = repoType === 'dataset' ? 'datasets/' : ''
  const api = '/api/' + repoType + 's/'
  // FineWeb alone lists tens of thousands of shards. Its card contains the dataset configurations.
  const query =
    repoType === 'model'
      ? 'blobs=true'
      : new URLSearchParams(
          ['sha', 'private', 'gated', 'tags', 'cardData', 'likes', 'downloads', 'usedStorage'].map((field) => [
            'expand',
            field,
          ]),
        ).toString()
  const rev = options.revision

  if (rev !== undefined && (!rev || rev === '.' || rev === '..')) {
    throw new HuggingFaceError('invalidOptions', 'Expected a non-empty Hub revision.')
  }

  return runExtraction(HUGGING_FACE, options, async (session) => {
    const read = hubReader(session, credential(options.env, 'HF_TOKEN'))
    const info = jsonObject(
      await read(api + id + (rev ? '/revision/' + encodeURIComponent(rev) : '') + '?' + query, 'info'),
    )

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
      throw new HuggingFaceError('invalidDocument', 'Hub metadata does not identify a public repository revision.')
    }

    const repoPath = '/' + prefix + info.id
    const canonicalUrl = 'https://huggingface.co' + repoPath
    const raw = repoPath + '/raw/' + commit + '/'
    const hasConfig =
      repoType === 'model' &&
      Array.isArray(info.siblings) &&
      info.siblings.some((file) => asRecord(file)?.rfilename === 'config.json')
    const gated = typeof info.gated === 'boolean' ? info.gated : text(info.gated)
    // Gated repositories can publish a card while restricting the weights and config.
    const readOptional = async (path: string) => {
      try {
        return await read(path, 'optional')
      } catch (error) {
        if (gated && error instanceof HuggingFaceError && error.code === 'accessDenied') {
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
    const cardFields = asRecord(camelCaseKeys(cardData, CARD_JSON)) ?? {}
    const card: HuggingFaceCard | undefined =
      cardText === undefined
        ? undefined
        : {
            sourceUrl: canonicalUrl + '/blob/' + commit + '/README.md',
            authorMarkdown: cardText.replace(/^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\n)?---[ \t]*(?:\r?\n|$)/, ''),
          }
    const body = card
      ? normalizeAuthorMarkdown(card.authorMarkdown, {
          linkBase: canonicalUrl + '/blob/' + commit + '/',
          imageBase: canonicalUrl + '/resolve/' + commit + '/',
          renderHtml: renderCardHtml,
        })
      : undefined
    const data: RepositoryDetails =
      repoType === 'model'
        ? {
            repoType,
            model: modelMetadata(info, cardFields, tags, jsonObject(config, true), canonicalUrl + '/blob/' + commit),
          }
        : { repoType, dataset: datasetMetadata(cardFields, tags) }
    const languages = strings(cardFields.language)
    const licenses = strings(cardFields.license)
    const details = [
      ...summary(data),
      ...languages.map((s) => 'Language: ' + escapeMarkdown(s)),
      ...licenses.map((s) => 'License: ' + escapeMarkdown(s)),
    ]

    if (revisionBytes !== undefined) {
      details.push('Repository at this revision: ' + revisionBytes + ' bytes')
    }

    const markdown =
      ['# ' + escapeMarkdown(info.id), details.map((line) => '- ' + line).join('\n'), body?.markdown]
        .filter(Boolean)
        .join('\n\n') + '\n'
    const revisionUrl = canonicalUrl + '/tree/' + commit

    return {
      source: 'huggingface',
      schemaVersion: 1,
      canonicalUrl,
      citationUrl: card?.sourceUrl ?? revisionUrl,
      title: info.id,
      markdown,
      links: body?.links ?? [],
      images: body?.images ?? [],
      ...data,
      id: info.id,
      commit,
      revisionUrl,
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
    }
  })
}
