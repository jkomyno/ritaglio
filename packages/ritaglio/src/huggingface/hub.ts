import { HuggingFaceError } from './error'
import { parseForeignJson, parseJson, type CamelCaseOptions } from '../internal/json'
import { asRecord } from '../internal/record'
import type { Session, Source } from '../internal/request'

export interface ExtractHuggingFaceOptions {
  env?: { readonly HF_TOKEN?: string | undefined } | Readonly<Record<string, string | undefined>>
  revision?: string
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  signal?: AbortSignal
  timeoutMs?: number
}

export type RepoKind = 'model' | 'dataset'

export function validId(id: unknown): id is string {
  return typeof id === 'string' && /^[\w-][\w.-]*(?:\/[\w-][\w.-]*)?$/.test(id) && !id.includes('..')
}

export function reference(input: string): { kind: RepoKind; id: string } {
  const url = URL.canParse(input) ? new URL(input) : undefined
  const parts = url?.pathname.replace(/^\/|\/$/g, '').split('/') ?? []
  const kind = parts[0] === 'datasets' ? 'dataset' : 'model'

  if (kind === 'dataset') {
    parts.shift()
  }

  const id = parts.join('/')

  if (
    !url ||
    url.origin !== 'https://huggingface.co' ||
    url.username ||
    url.password ||
    !validId(id) ||
    (kind === 'model' &&
      /^(?:spaces|buckets|datasets|api|models|collections|papers|docs|organizations|settings)(?:\/|$)/.test(id))
  ) {
    throw new HuggingFaceError('invalid_url', 'Expected a Hugging Face model or dataset repository URL.')
  }

  return { kind, id }
}

export const HUGGING_FACE: Source = { name: 'Hugging Face', error: HuggingFaceError }

const MAX_BYTES = 12 * 1024 * 1024

export function hubReader(
  session: Session,
  token: string | undefined,
): (path: string, optional?: boolean) => Promise<string | undefined> {
  const request = {
    accept: '*/*',
    maxBytes: MAX_BYTES,
    headers: token ? { Authorization: 'Bearer ' + token } : undefined,
  }

  return async (path, optional = false) => {
    const url = 'https://huggingface.co' + path

    return optional ? (await session.readOptional(url, request))?.text : (await session.read(url, request)).text
  }
}

// Safetensors parameter counts are keyed by dtype label. The card is the author's front matter, returned verbatim.
const HUB_JSON: CamelCaseOptions = { maps: new Set(['parameters']), documents: new Set(['cardData']) }

/** Dataset configurations and splits are keyed by their names. */
export const CARD_JSON: CamelCaseOptions = { maps: new Set(['dataFiles', 'splits']) }

/** Parses a Hub API response with camelCase keys. A `foreign` document, such as `config.json`, keeps its keys. */
export function jsonObject(text: string | undefined, foreign = false): Record<string, unknown> | undefined {
  if (text === undefined) {
    return undefined
  }

  const record = asRecord(foreign ? parseForeignJson(text) : parseJson(text, HUB_JSON))

  if (!record) {
    throw new HuggingFaceError('invalid_document', 'Expected a JSON object from Hugging Face.')
  }

  return record
}
