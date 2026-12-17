import { apiClient, GITHUB, rawClient } from './api'
import { GitHubError } from './error'
import { parseLanguages, parseRepository, parseRoot } from './repository'
import { runExtraction } from '../internal/request'
import { readReadmeSource, readReadme, type GitHubReadme, type RenderedReadme } from './readme'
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
  /** Default `true`: reads the license files. `false` skips those requests. `licenseId` stays available. */
  readonly licenses?: boolean | undefined
  /** Default `true`: reads the languages GitHub detects. `false` skips that request. */
  readonly languages?: boolean | undefined
}

/** Reads `env.GH_TOKEN`, then `env.GITHUB_TOKEN`, as the gh CLI does. */
export interface ExtractGitHubOptions extends CommonOptions, GitHubSettings {}

/** A license file in the root directory, such as `LICENSE`, `LICENCE.md`, or `COPYING`. */
export interface GitHubLicense {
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
  /** The SPDX identifier GitHub detects, such as `MIT`. Absent when it finds no license or does not recognize it. */
  licenseId?: string
  /** Up to five, by name. Empty when there are none, absent when the `licenses` setting is `false`. */
  licenses?: GitHubLicense[]
  /** Largest first, for the default branch. Empty when GitHub detects none, absent when the setting is `false`. */
  languages?: GitHubLanguage[]
}

function fileUrl(directory: string, path: string): string {
  return directory + '/' + encodeURIComponent(path)
}

/**
 * Extracts a public GitHub repository's metadata and languages, and its README and license files at the default branch's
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
    const raw = rawClient(session)
    const repo = parseRepository(await get('/repos/' + requested, JSON_TYPE, 'repository'))
    const base = '/repos/' + repo.repository
    const [root, languages] = await Promise.all([
      get(base + '/git/trees/HEAD', JSON_TYPE, 'root').then(parseRoot),
      options.languages === false ? undefined : get(base + '/languages', JSON_TYPE, 'languages').then(parseLanguages),
    ])
    const { commit } = root
    const canonicalUrl = 'https://github.com/' + repo.repository
    const blobUrl = canonicalUrl + '/blob/' + commit
    const rawUrl = 'https://raw.githubusercontent.com/' + repo.repository + '/' + commit
    const readReadmeFile = async (): Promise<RenderedReadme | undefined> => {
      if (root.readme) {
        return readReadmeSource(await raw(fileUrl(rawUrl, root.readme)), root.readme, blobUrl, rawUrl)
      }

      const html = root.otherReadme
        ? await get(base + '/readme?ref=' + commit, 'application/vnd.github.html+json', 'readme')
        : undefined

      return html === undefined ? undefined : readReadme(html, blobUrl, rawUrl)
    }
    const readLicense = async (path: string): Promise<GitHubLicense> => ({
      path,
      sourceUrl: fileUrl(blobUrl, path),
      text: await raw(fileUrl(rawUrl, path)),
    })
    const [rendered, licenses] = await Promise.all([
      readReadmeFile(),
      options.licenses === false ? undefined : Promise.all(root.licenses.map(readLicense)),
    ])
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
      ...(licenses ? { licenses } : {}),
      ...(languages ? { languages } : {}),
    }
  })
}
