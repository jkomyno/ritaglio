import { ERROR_CODES, RitaglioError } from '../errors'

/**
 * Every code a `GitHubError` can carry: the shared `EXTRACTION_ERROR_CODES` and `emptyRepository`, for a repository
 * without commits.
 */
export const GITHUB_ERROR_CODES: (typeof ERROR_CODES)['ritaglio/github'] = ERROR_CODES['ritaglio/github']

export type GitHubErrorCode = (typeof GITHUB_ERROR_CODES)[number]

/** Thrown by `extractGitHub` with a code from {@link GITHUB_ERROR_CODES}. */
export class GitHubError extends RitaglioError<'ritaglio/github'> {
  readonly moduleName = 'ritaglio/github'
  override name = 'GitHubError'
}
