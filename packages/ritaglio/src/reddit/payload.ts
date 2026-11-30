import { boolean, nullable, object, optional, string, unixSecondsToIso, unknown, withDefault } from '../internal/parse'

import type { Schema } from '../internal/parse'

/**
 * The parts of a Reddit submission Ritaglio reads. A field Reddit may omit is `undefined`. A visibility or destination
 * override that is present but malformed fails the parse instead of passing as absent.
 */
export interface SubmissionPayload {
  permalink: string
  subreddit: string
  isSelf: boolean
  title: string
  selftext: string
  selftextHtml: string | undefined
  removedByCategory: unknown
  subredditType: string | undefined
  url: string | undefined
  urlOverriddenByDest: string | undefined
  thumbnail: string | undefined
  author: string | undefined
  /** The creation time as an ISO 8601 string, converted from Reddit's Unix seconds. */
  createdUtc: string | undefined
}

/** Parses a submission from Reddit's API or the Arctic Shift archive. */
export const submissionPayload: Schema<SubmissionPayload> = object({
  permalink: string,
  subreddit: string,
  isSelf: boolean,
  title: string,
  selftext: string,
  selftextHtml: withDefault(string, undefined),
  removedByCategory: unknown,
  subredditType: optional(string),
  url: withDefault(string, undefined),
  urlOverriddenByDest: optional(nullable(string)),
  thumbnail: withDefault(string, undefined),
  author: withDefault(string, undefined),
  createdUtc: withDefault(unixSecondsToIso, undefined),
})
