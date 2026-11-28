import { HuggingFaceError } from './error'
import { parseForeignJson, parseJson, type CamelCaseOptions } from '../internal/json'
import { asRecord } from '../internal/record'
import type { ReadRequest, Session, Source } from '../internal/request'

export const HUGGING_FACE: Source = { name: 'Hugging Face', error: HuggingFaceError }

const MAX_BYTES = 12 * 1024 * 1024

/** How a Hub read treats a missing document: `info` is the repository metadata, `optional` a file that may be absent. */
export type HubRead = 'required' | 'optional' | 'info'

export function hubReader(
  session: Session,
  token: string | undefined,
): (path: string, read?: HubRead) => Promise<string | undefined> {
  const request: ReadRequest = {
    accept: '*/*',
    maxBytes: MAX_BYTES,
    headers: token ? { Authorization: 'Bearer ' + token } : undefined,
  }
  // Without a token, the Hub answers 401 for a repository that is missing or private. A public one is always readable.
  const info: ReadRequest = {
    ...request,
    reject: ({ status }) =>
      status === 401 && !token
        ? new HuggingFaceError('unavailable', 'The public repository is unavailable.', { status })
        : undefined,
  }

  return async (path, read = 'required') => {
    const url = 'https://huggingface.co' + path

    if (read === 'optional') {
      return (await session.readOptional(url, request))?.text
    }

    return (await session.read(url, read === 'info' ? info : request)).text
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
    throw new HuggingFaceError('invalidDocument', 'Expected a JSON object from Hugging Face.')
  }

  return record
}
