import type { UrlReferenceOf } from '../internal/reference'

const RESERVED = /^(?:spaces|buckets|datasets|api|models|collections|papers|docs|organizations|settings)(?:\/|$)/

export function validId(id: unknown): id is string {
  return typeof id === 'string' && /^[\w-][\w.-]*(?:\/[\w-][\w.-]*)?$/.test(id) && !id.includes('..')
}

/** Matches a Hugging Face model or dataset repository URL. Never throws. */
export function matchHuggingFaceUrl(input: string): UrlReferenceOf<'huggingface'> | undefined {
  const url = URL.canParse(input) ? new URL(input) : undefined
  const parts = url?.pathname.replace(/^\/|\/$/g, '').split('/') ?? []
  const repoType = parts[0] === 'datasets' ? 'dataset' : 'model'

  if (repoType === 'dataset') {
    parts.shift()
  }

  const id = parts.join('/')

  if (
    !url ||
    url.origin !== 'https://huggingface.co' ||
    url.username ||
    url.password ||
    !validId(id) ||
    (repoType === 'model' && RESERVED.test(id))
  ) {
    return undefined
  }

  return { source: 'huggingface', key: 'huggingface:' + repoType + ':' + id, repoType, id }
}
