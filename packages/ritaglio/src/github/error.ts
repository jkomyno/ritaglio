import { EXTRACTION_ERROR_CODES, RitaglioError } from '../errors'

/**
 * Every code a `GitHubError` can carry: the shared {@link EXTRACTION_ERROR_CODES} and
 * `empty_repository`: the repository exists but has no commits.
 */
export const GITHUB_ERROR_CODES: readonly [...typeof EXTRACTION_ERROR_CODES, 'empty_repository'] = Object.freeze([
  ...EXTRACTION_ERROR_CODES,
  'empty_repository',
] as const)

export type GitHubErrorCode = (typeof GITHUB_ERROR_CODES)[number]

/** Thrown by `extractGitHub` with a code from {@link GITHUB_ERROR_CODES}. */
export class GitHubError extends RitaglioError<GitHubErrorCode> {
  readonly moduleName = 'ritaglio/github'
  override name = 'GitHubError'
}
