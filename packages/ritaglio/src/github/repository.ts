import { parseForeignJson, parseJson } from '../internal/json'
import {
  array,
  boolean,
  entries,
  nullable,
  number,
  object,
  optional,
  parse,
  string,
  transform,
} from '../internal/parse'
import { GitHubError } from './error'
import { MARKDOWN_README } from './readme'
import { repositoryName } from './url'

import type { Schema } from '../internal/parse'
import type { GitHubExtraction, GitHubLanguage } from './index'

const visibilityPayload = object({ private: boolean, visibility: optional(string) })

/** GitHub's SPDX placeholder for a license it cannot identify. */
const UNIDENTIFIED = 'NOASSERTION'

const repositoryPayload = object({
  fullName: transform(string, (name) => (repositoryName.test(name) ? name : undefined)),
  defaultBranch: transform(string, (branch) => branch || undefined),
  description: transform(nullable(string), (description) => description ?? null),
  topics: array(string),
  stargazersCount: transform(number, (count) => (Number.isSafeInteger(count) ? count : undefined)),
  license: optional(nullable(object({ spdxId: nullable(string) }))),
})

const rootPayload = object({
  sha: transform(string, (sha) => (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha) ? sha : undefined)),
  tree: array(object({ path: string, mode: string, type: string })),
})

/** Git's modes for a regular and an executable file. A symbolic link's content is only its target path. */
const FILE_MODES = new Set(['100644', '100755'])
const README = /^readme(?:\.|$)/i
const PLAIN_README = /^readme(?:\.txt)?$/i
/** Where else GitHub looks for a README. */
const README_DIRECTORIES = new Set(['.github', 'docs'])
/** `LICENSE`, `LICENCE.md`, `LICENSE-APACHE-2.0`, `MIT-LICENSE`, `UNLICENSE`, `COPYING`, or `COPYING3.LIB`. */
const LICENSE =
  /^(?:(?:[a-z\d.]+-)?(?:un)?licen[sc]e(?:[-_][a-z\d_-]+(?:\.\d+)*)?(?:\.(?:md|markdown|txt|rst|html))?|copying\d*(?:\.(?:lib|lesser|runtime|md|txt))?)$/i
/** Bounds how many files one repository can make Ritaglio read. */
const MAX_LICENSES = 5

const languagesPayload = transform(entries(number), byShare)

function byShare(sizes: [name: string, bytes: number][]): GitHubLanguage[] {
  const total = sizes.reduce((sum, [, bytes]) => sum + bytes, 0)

  return sizes
    .map(([name, bytes]) => ({ name, bytes, percentage: Math.round((bytes / total) * 1000) / 10 }))
    .toSorted((left, right) => right.bytes - left.bytes)
}

function read<Parsed>(schema: Schema<Parsed>, payload: unknown, field: string): Parsed {
  const result = parse(schema, payload)

  if (result.issues) {
    throw new GitHubError('invalidDocument', 'GitHub returned invalid ' + field + '.')
  }

  return result.value
}

type RepositoryMetadata = Pick<
  GitHubExtraction,
  'repository' | 'defaultBranch' | 'description' | 'topics' | 'stars' | 'licenseId'
>

/** Parses a public repository's metadata. */
export function parseRepository(text?: string): RepositoryMetadata {
  const payload = parseJson(text ?? 'null')
  const access = read(visibilityPayload, payload, 'repository visibility')

  if (access.private || access.visibility === 'private' || access.visibility === 'internal') {
    throw new GitHubError('unavailable', 'Expected a public repository.')
  }

  const { fullName, defaultBranch, description, topics, stargazersCount, license } = read(
    repositoryPayload,
    payload,
    'repository metadata',
  )
  const spdxId = license?.spdxId

  return {
    repository: fullName,
    defaultBranch,
    description,
    topics,
    stars: stargazersCount,
    ...(spdxId && spdxId !== UNIDENTIFIED ? { licenseId: spdxId } : {}),
  }
}

/** What the root directory at the default branch's current commit offers. */
export interface RepositoryRoot {
  commit: string
  /** A README whose source Ritaglio can read: Markdown or plain text. */
  readme: string | undefined
  /** Whether GitHub may find a README that `readme` does not name, in another format or directory. */
  otherReadme: boolean
  licenses: string[]
}

/** Parses the root directory's listing. Asked for a ref, GitHub reports the commit it resolved to as `sha`. */
export function parseRoot(text?: string): RepositoryRoot {
  const { sha, tree } = read(rootPayload, parseJson(text ?? 'null'), 'file listing')
  const files = tree.filter(({ type, mode }) => type === 'blob' && FILE_MODES.has(mode)).map(({ path }) => path)
  const readmes = files.filter((path) => README.test(path))
  const plain = readmes.length === 1 ? readmes.find((path) => PLAIN_README.test(path)) : undefined

  return {
    commit: sha,
    readme: readmes.find((path) => MARKDOWN_README.test(path)) ?? plain,
    otherReadme: tree.some(({ path, type }) =>
      type === 'tree' ? README_DIRECTORIES.has(path.toLowerCase()) : README.test(path),
    ),
    licenses: files.filter((path) => LICENSE.test(path)).slice(0, MAX_LICENSES),
  }
}

/** Parses the byte count of each language, whose names GitHub sends as keys. */
export function parseLanguages(text?: string): GitHubLanguage[] {
  return read(languagesPayload, parseForeignJson(text ?? 'null'), 'language data')
}
