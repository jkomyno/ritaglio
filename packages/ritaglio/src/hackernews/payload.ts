import {
  array,
  boolean,
  lazy,
  nullable,
  number,
  object,
  string,
  transform,
  unixSecondsToIso,
  withDefault,
} from '../internal/parse'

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
