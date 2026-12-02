import { parseJson } from '../internal/json'
import { parse } from '../internal/parse'
import { HackerNewsError } from './error'
import { itemPayload, type ItemPayload } from './payload'

import type { Session } from '../internal/request'

export async function readItem(session: Session, id: string): Promise<ItemPayload> {
  try {
    const document = await session.read('https://hn.algolia.com/api/v1/items/' + id, {
      accept: 'application/json',
      contentTypes: ['application/json'],
      maxBytes: 4 * 1024 * 1024,
    })
    const result = parse(itemPayload, parseJson(document.text))

    if (result.issues || result.value.id !== id) {
      throw new HackerNewsError('upstreamFailure', 'Algolia returned an invalid Hacker News item.')
    }

    return result.value
  } catch (cause) {
    if (cause instanceof SyntaxError || (cause instanceof HackerNewsError && cause.code === 'invalidDocument')) {
      throw new HackerNewsError('upstreamFailure', 'Algolia returned an unreadable Hacker News item.', { cause })
    }

    throw cause
  }
}
