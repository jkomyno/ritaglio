import { fetchSameOrigin } from '../internal/request'
import { readBoundedText } from '../internal/text'
import { asRecord } from '../internal/record'

export type HuggingFaceErrorCode =
  | 'invalid_url'
  | 'unavailable'
  | 'access_denied'
  | 'rate_limited'
  | 'invalid_document'
  | 'upstream_failure'
  | 'response_too_large'
  | 'timeout'
export class HuggingFaceError extends Error {
  constructor(
    public readonly code: HuggingFaceErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'HuggingFaceError'
  }
}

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

export function hubReader(options: ExtractHuggingFaceOptions, signal: AbortSignal) {
  const headers = new Headers({ 'User-Agent': 'ritaglio' })

  if (options.env?.HF_TOKEN) {
    headers.set('Authorization', 'Bearer ' + options.env.HF_TOKEN)
  }

  return async (path: string, optional = false): Promise<string | undefined> => {
    const response = await fetchSameOrigin(
      'https://huggingface.co',
      path,
      options.fetch ?? fetch,
      { headers, signal },
      () => new HuggingFaceError('upstream_failure', 'Could not follow the repository redirect.'),
    )

    if (response.status === 404 && optional) {
      return undefined
    }

    if (response.status === 404) {
      throw new HuggingFaceError('unavailable', 'Repository or revision unavailable.')
    }

    if (response.status === 401 || response.status === 403) {
      throw new HuggingFaceError('access_denied', 'Hugging Face denied access.')
    }

    if (response.status === 429) {
      throw new HuggingFaceError('rate_limited', 'Hugging Face rate limited the request.')
    }

    if (!response.ok || !response.body) {
      throw new HuggingFaceError('upstream_failure', 'Hugging Face returned HTTP ' + response.status)
    }

    return readBoundedText(
      response.body,
      12 * 1024 * 1024,
      () => new HuggingFaceError('response_too_large', 'Hub document exceeds the size limit.'),
    )
  }
}

export function jsonObject(text: string | undefined): Record<string, unknown> | undefined {
  if (text === undefined) {
    return undefined
  }

  const record = asRecord(JSON.parse(text))

  if (!record) {
    throw new HuggingFaceError('invalid_document', 'Expected a JSON object from Hugging Face.')
  }

  return record
}
