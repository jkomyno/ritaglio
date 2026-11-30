import { camelCaseKeys } from '../internal/json'
import { asRecord } from '../internal/record'
import { validId } from './url'
import { ggufFilenamePrecision, isSafetensorsDtype, type SafetensorsDtype, type GgufFileEncoding } from './precision'

export function strings(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value]
  }

  return Array.isArray(value) ? value.filter((item: unknown): item is string => typeof item === 'string') : []
}

export function nonnegativeInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

export function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

/** One weight file of a model, or the shards of one checkpoint grouped together, such as a GGUF quantization. */
export interface ModelVariant {
  path: string
  format: string
  quantization?: string
  encoding?: GgufFileEncoding
  files: { path: string; url: string; bytes?: number }[]
  bytes?: number
}

function variants(siblings: unknown, source: string): ModelVariant[] {
  const groups = new Map<string, ModelVariant>()
  const shardCounts = new Map<string, number>()

  for (const item of Array.isArray(siblings) ? siblings : []) {
    const file = asRecord(item)
    const path = text(file?.rfilename)
    const format = path?.match(/\.(gguf|onnx|safetensors|bin|pt|pth|ggml|tflite|h5|msgpack)$/i)?.[1]?.toLowerCase()

    if (!format || !path || path.split('/').some((part) => !part || part === '.' || part === '..')) {
      continue
    }

    const shard = /-(\d{5})-of-(\d{5})(?=\.[^./]+$)/.exec(path)
    // Retain the shard count in the key so separate file sets remain distinguishable.
    const key = shard ? path.replace(shard[0], '-*-of-' + shard[2]) : path

    if (shard) {
      shardCounts.set(key, Number(shard[2]))
    }

    let variant = groups.get(key)

    if (!variant) {
      const filename = path.split('/').at(-1) ?? ''
      const precision = format === 'gguf' ? ggufFilenamePrecision(filename) : {}

      variant = { path: key, format, ...precision, files: [] }
      groups.set(key, variant)
    }

    const url = source + '/' + path.split('/').map(encodeURIComponent).join('/')

    variant.files.push({ path, url, bytes: nonnegativeInteger(file?.size) })
  }

  for (const variant of groups.values()) {
    const sizes = variant.files.map((file) => file.bytes)

    if (sizes.length === (shardCounts.get(variant.path) ?? 1) && sizes.every((size) => size !== undefined)) {
      variant.bytes = sizes.reduce((a, b) => a + b, 0)
    }
  }

  return [...groups.values()]
}

export interface BaseModel {
  id: string
  url: string
  relation?: string
}

function lineage(card: Record<string, unknown>, tags: string[]): BaseModel[] {
  const bases = new Map<string, BaseModel>()

  function add(id: string, relation?: string) {
    if (!validId(id)) {
      return
    }

    const prior = bases.get(id)

    bases.set(id, { id, url: 'https://huggingface.co/' + id, relation: prior?.relation ?? relation })
  }

  for (const id of strings(card.baseModel)) {
    add(id, text(card.baseModelRelation))
  }

  for (const tag of tags) {
    const match = /^base_model:(?:([^:]+):)?([^:]+)$/.exec(tag)

    if (match) {
      add(match[2], match[1])
    }
  }

  return [...bases.values()]
}

export interface ModelMetadata {
  task?: string
  library?: string
  architectures: string[]
  modelType?: string
  baseModels: BaseModel[]
  quantization: { method?: string; algorithm?: string; tags: string[] }
  parameters: {
    safetensors?: number
    gguf?: number
    byDtype: Record<string, number>
    knownByDtype: Partial<Record<SafetensorsDtype, number>>
  }
  contextLength?: number
  config?: Record<string, unknown>
  variants: ModelVariant[]
}

export function modelMetadata(
  info: Record<string, unknown>,
  card: Record<string, unknown>,
  tags: string[],
  rawConfig: Record<string, unknown> | undefined,
  source: string,
): ModelMetadata {
  const config = rawConfig && asRecord(camelCaseKeys(rawConfig))
  const summary = asRecord(info.config)
  const gguf = asRecord(info.gguf)
  const tensors = asRecord(info.safetensors)
  const quant = asRecord(config?.quantizationConfig) ?? asRecord(summary?.quantizationConfig)
  const byDtype: Record<string, number> = Object.fromEntries(
    Object.entries(asRecord(tensors?.parameters) ?? {}).filter(
      (entry): entry is [string, number] => nonnegativeInteger(entry[1]) !== undefined,
    ),
  )
  const knownByDtype: Partial<Record<SafetensorsDtype, number>> = {}

  for (const [label, count] of Object.entries(byDtype)) {
    if (isSafetensorsDtype(label)) {
      knownByDtype[label] = count
    }
  }

  return {
    task: text(info.pipelineTag),
    library: text(info.libraryName) ?? text(card.libraryName),
    architectures: strings(config?.architectures ?? summary?.architectures),
    modelType: text(config?.modelType) ?? text(summary?.modelType) ?? text(gguf?.architecture),
    contextLength:
      nonnegativeInteger(gguf?.contextLength) ??
      nonnegativeInteger(config?.maxPositionEmbeddings) ??
      nonnegativeInteger(asRecord(config?.textConfig)?.maxPositionEmbeddings),
    baseModels: lineage(card, tags),
    config: rawConfig,
    quantization: {
      method: text(quant?.quantMethod),
      algorithm: text(quant?.quantAlgo),
      tags: tags.filter((tag) =>
        /^(?:[248]-bit|u?int[248]|fp[48]|nvfp4|awq|gptq|gguf|modelopt|bitsandbytes)$/i.test(tag),
      ),
    },
    parameters: {
      safetensors: nonnegativeInteger(tensors?.total),
      gguf: nonnegativeInteger(gguf?.total),
      byDtype,
      knownByDtype,
    },
    variants: variants(info.siblings, source),
  }
}

export interface DatasetMetadata {
  tasks: string[]
  formats: string[]
  sizeCategories: string[]
  configurations: { name: string; splits: string[] }[]
}

export function datasetMetadata(card: Record<string, unknown>, tags: string[]): DatasetMetadata {
  const configs = new Map<string, Set<string>>()

  function add(name: unknown, splits: string[]) {
    if (typeof name !== 'string') {
      return
    }

    const set = configs.get(name) ?? new Set<string>()

    for (const split of splits) {
      set.add(split)
    }

    configs.set(name, set)
  }

  for (const entry of Array.isArray(card.configs) ? card.configs : []) {
    const config = asRecord(entry)
    const files = config?.dataFiles
    const splits = Array.isArray(files)
      ? files.flatMap((file) => strings(asRecord(file)?.split))
      : Object.keys(asRecord(files) ?? {})

    add(config?.configName, splits)
  }

  for (const entry of Array.isArray(card.datasetInfo) ? card.datasetInfo : [card.datasetInfo]) {
    const info = asRecord(entry)

    if (info) {
      add(
        info.configName ?? 'default',
        Array.isArray(info.splits)
          ? info.splits.flatMap((split) => strings(asRecord(split)?.name))
          : Object.keys(asRecord(info.splits) ?? {}),
      )
    }
  }

  return {
    tasks: strings(card.taskCategories),
    formats: tags.filter((tag) => tag.startsWith('format:')).map((tag) => tag.slice(7)),
    sizeCategories: strings(card.sizeCategories),
    configurations: [...configs].map(([name, splits]) => ({ name, splits: [...splits] })),
  }
}
