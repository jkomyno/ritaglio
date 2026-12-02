import {
  array,
  boolean,
  lazy,
  nullable,
  number,
  object,
  parse,
  string,
  transform,
  unixSecondsToIso,
  withDefault,
} from '../internal/parse'
import { HackerNewsError } from './error'

import type { Schema } from '../internal/parse'

export interface ItemPayload {
  id: string
  type: string
  author: string | undefined
  createdAtI: string
  title: string | undefined
  url: string | undefined
  text: string | undefined
  points: number | undefined
  deleted: boolean
  dead: boolean
  children: ItemPayload[]
}

/** The parts of the Algolia item tree Ritaglio reads. */
export const itemPayload: Schema<ItemPayload> = object({
  id: transform(number, (id) => (Number.isSafeInteger(id) && id > 0 ? String(id) : undefined)),
  type: string,
  author: nullable(transform(string, (author) => author.replace(/\s+/g, ' ').trim())),
  createdAtI: unixSecondsToIso,
  title: nullable(string),
  url: nullable(string),
  text: nullable(string),
  points: nullable(number),
  deleted: withDefault(boolean, false),
  dead: withDefault(boolean, false),
  children: array(lazy(() => itemPayload)),
})

const commentLimit = transform(number, (limit) => (Number.isSafeInteger(limit) && limit >= 0 ? limit : undefined))
const defaultCommentLimit = withDefault(commentLimit, 50)

export function parseMaxComments(input: unknown): number {
  const setting = parse(input === undefined ? defaultCommentLimit : commentLimit, input)

  if (setting.issues) {
    throw new HackerNewsError('invalidOptions', 'Expected maxComments to be a non-negative safe integer.')
  }

  return setting.value
}
