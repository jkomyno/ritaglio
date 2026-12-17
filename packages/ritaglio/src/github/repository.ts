import { parseForeignJson, parseJson } from '../internal/json'
import {
  array,
  boolean,
  entries,
  literal,
  nullable,
  number,
  object,
  optional,
  parse,
  string,
  transform,
  unknown,
} from '../internal/parse'
import { GitHubError } from './error'
import { repositoryName } from './url'

import type { Schema } from '../internal/parse'
import type { GitHubExtraction, GitHubLanguage, GitHubLicense } from './index'

const visibilityPayload = object({ private: boolean, visibility: optional(string) })

const repositoryPayload = object({
  fullName: transform(string, (name) => (repositoryName.test(name) ? name : undefined)),
  defaultBranch: transform(string, (branch) => branch || undefined),
  description: transform(nullable(string), (description) => description ?? null),
  topics: array(string),
  stargazersCount: transform(number, (count) => (Number.isSafeInteger(count) ? count : undefined)),
  license: nullable(unknown),
})

/** GitHub's SPDX placeholder for a license file it cannot identify. */
const UNIDENTIFIED = 'NOASSERTION'

const licensePayload = object({
  path: string,
  encoding: literal('base64'),
  content: transform(string, decodeBase64),
  license: nullable(object({ spdxId: nullable(string) })),
})

const languagesPayload = transform(entries(number), byShare)

function decodeBase64(content: string): string | undefined {
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(content), (char) => char.charCodeAt(0)))
  } catch {
    return undefined
  }
}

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

type RepositoryMetadata = Pick<GitHubExtraction, 'repository' | 'defaultBranch' | 'description' | 'topics' | 'stars'>

/** Parses a public repository's metadata. `hasLicense` says whether GitHub found a license file in it. */
export function parseRepository(text?: string): { metadata: RepositoryMetadata; hasLicense: boolean } {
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

  return {
    metadata: { repository: fullName, defaultBranch, description, topics, stars: stargazersCount },
    hasLicense: license !== undefined,
  }
}

/** Parses the license file GitHub detected. `blob` is the repository's file URL at the commit it was read from. */
export function parseLicense(text: string, blob: string): GitHubLicense {
  const { path, content, license } = read(licensePayload, parseJson(text), 'license data')
  const spdxId = license?.spdxId

  return {
    ...(spdxId && spdxId !== UNIDENTIFIED ? { spdxId } : {}),
    path,
    sourceUrl: blob + '/' + path.split('/').map(encodeURIComponent).join('/'),
    text: content,
  }
}

/** Parses the byte count of each language, whose names GitHub sends as keys. */
export function parseLanguages(text: string): GitHubLanguage[] {
  return read(languagesPayload, parseForeignJson(text), 'language data')
}
