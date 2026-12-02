import { parseJson } from '../internal/json'
import { parse } from '../internal/parse'
import { HackerNewsError } from './error'
import { itemPayload, type ItemPayload } from './payload'

import type { Session } from '../internal/request'

const MAX_BYTES = 4 * 1024 * 1024

export async function readItem(session: Session, id: string): Promise<ItemPayload> {
  const { text } = await session.read('https://hn.algolia.com/api/v1/items/' + id, {
    accept: 'application/json',
    contentTypes: ['application/json'],
    maxBytes: MAX_BYTES,
  })
  const item = parse(itemPayload, parseJson(text))

  if (item.issues) {
    throw new HackerNewsError('invalidDocument', 'Invalid Hacker News item.')
  }

  if (item.value.id !== id) {
    throw new HackerNewsError('invalidDocument', 'Algolia returned a different Hacker News item.')
  }

  return item.value
}
