import { apiClient, GITHUB } from './api'
import { GitHubError } from './error'
import { parseLanguages, parseLicense, parseRepository } from './repository'
import { runExtraction } from '../internal/request'
import { readReadme, type GitHubReadme } from './readme'
import { escapeMarkdown } from '../internal/markdown'
import { credential } from '../internal/options'
import { matchGitHubRepositoryUrl } from './url'

import type { ExtractionEnvelope } from '../internal/extraction'
import type { CommonOptions } from '../internal/options'

export { GitHubError, GITHUB_ERROR_CODES, type GitHubErrorCode } from './error'
export type { GitHubReadme } from './readme'
export { extractGitHubWorkItem, type GitHubComment, type GitHubWorkItemExtraction } from './work-item'

/** Settings for GitHub repositories. `ExtractOptions` accepts them under `github`. Issues and pull requests ignore them. */
export interface GitHubSettings {
  /** Default `true`: reads the license file when GitHub detects one. `false` skips that request. */
  readonly license?: boolean | undefined
  /** Default `true`: reads the languages GitHub detects. `false` skips that request. */
  readonly languages?: boolean | undefined
}

/** Reads `env.GH_TOKEN`, then `env.GITHUB_TOKEN`, as the gh CLI does. */
export interface ExtractGitHubOptions extends CommonOptions, GitHubSettings {}

/** The license file GitHub detects, such as `LICENSE`, `LICENCE.md`, or `COPYING`. */
export interface GitHubLicense {
  /** The SPDX identifier, such as `MIT`. Absent when GitHub does not recognize the license. */
  spdxId?: string
  path: string
  /** The file at `commit`. */
  sourceUrl: string
  /** The file's content, as written. */
  text: string
}

export interface GitHubLanguage {
  /** GitHub's name for the language, such as `TypeScript`. */
  name: string
  bytes: number
  /** Share of the repository's code, rounded to one decimal as GitHub shows it. */
  percentage: number
}

const JSON_TYPE = 'application/vnd.github+json'

export interface GitHubExtraction extends ExtractionEnvelope<'github'> {
  kind?: never
  repository: string
  description: string | null
  defaultBranch: string
  topics: string[]
  stars: number
  commit: string
  readme?: GitHubReadme
  /** Absent when GitHub detects no license file, or when the `license` setting is `false`. */
  license?: GitHubLicense
  /** Largest first, for the default branch. Empty when GitHub detects none, absent when the setting is `false`. */
  languages?: GitHubLanguage[]
}

/**
 * Extracts a public GitHub repository's metadata and languages, and its README and license file at the default branch's
 * current commit.
 *
 * @throws {GitHubError} With a code from `GITHUB_ERROR_CODES`: `invalidUrl` before any request, `emptyRepository`
 * for a repository without commits, or a shared transport code.
 */
export async function extractGitHub(input: string, options: ExtractGitHubOptions = {}): Promise<GitHubExtraction> {
  const requested = matchGitHubRepositoryUrl(input)?.repository

  if (!requested) {
    throw new GitHubError('invalidUrl', 'Expected a public GitHub repository URL.')
  }

  return runExtraction(GITHUB, options, async (session) => {
    const get = apiClient(session, credential(options.env, 'GH_TOKEN', 'GITHUB_TOKEN'))
    const { metadata: repo, hasLicense } = parseRepository(await get('/repos/' + requested, JSON_TYPE, 'repository'))
    const base = '/repos/' + repo.repository
    const commit = (
      await get(base + '/commits/' + encodeURIComponent(repo.defaultBranch), 'application/vnd.github.sha', 'commit')
    )?.trim()

    if (!commit || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) {
      throw new GitHubError('invalidDocument', 'GitHub returned an invalid commit SHA.')
    }

    const canonicalUrl = 'https://github.com/' + repo.repository
    const [html, license, languages] = await Promise.all([
      get(base + '/readme?ref=' + commit, 'application/vnd.github.html+json', 'readme'),
      hasLicense && options.license !== false ? get(base + '/license?ref=' + commit, JSON_TYPE, 'license') : undefined,
      options.languages === false ? undefined : get(base + '/languages', JSON_TYPE, 'languages'),
    ])
    const rendered = html === undefined ? undefined : readReadme(html, repo.repository, commit)
    const markdown =
      [
        '# ' + escapeMarkdown(repo.repository),
        repo.description && escapeMarkdown(repo.description),
        rendered?.readme.markdown,
      ]
        .filter(Boolean)
        .join('\n\n') + '\n'

    return {
      source: 'github',
      canonicalUrl,
      citationUrl: rendered?.readme.sourceUrl ?? canonicalUrl + '/tree/' + commit,
      title: repo.repository,
      markdown,
      links: rendered?.links ?? [],
      images: rendered?.images ?? [],
      ...repo,
      commit,
      readme: rendered?.readme,
      ...(license === undefined ? {} : { license: parseLicense(license, canonicalUrl + '/blob/' + commit) }),
      ...(languages === undefined ? {} : { languages: parseLanguages(languages) }),
    }
  })
}
