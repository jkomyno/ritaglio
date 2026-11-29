import { parseJson } from '../internal/json'
import { asRecord } from '../internal/record'
import { GitHubError } from './error'
import { matchGitHubWorkItemUrl, repositoryName } from './url'

import type { GitHubWorkItemReference } from '../internal/reference'
import type { GitHubExtraction } from './index'
import type { GitHubComment, GitHubWorkItemExtraction } from './work-item'

function invalid(field: string): never {
  throw new GitHubError('invalidDocument', 'GitHub returned invalid ' + field + '.')
}

function record(value: unknown, field: string): Record<string, unknown> {
  return asRecord(value) ?? invalid(field)
}

function string(value: unknown, field: string): string {
  return typeof value === 'string' ? value : invalid(field)
}

function integer(value: unknown, field: string): number {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : invalid(field)
}

function author(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null
  }

  return string(record(value, 'user').login, 'user login')
}

type RepositoryMetadata = Pick<GitHubExtraction, 'repository' | 'defaultBranch' | 'description' | 'topics' | 'stars'>

export function parseRepository(text?: string): RepositoryMetadata {
  const item = record(parseJson(text ?? 'null'), 'repository metadata')

  if (item.private === true || item.visibility === 'private' || item.visibility === 'internal') {
    throw new GitHubError('unavailable', 'Expected a public repository.')
  }

  if (item.private !== false) {
    invalid('repository visibility')
  }

  const repository = string(item.fullName, 'repository name')
  const defaultBranch = string(item.defaultBranch, 'default branch')

  if (!repositoryName.test(repository) || !defaultBranch || !Array.isArray(item.topics)) {
    invalid('repository metadata')
  }

  return {
    repository,
    defaultBranch,
    description: item.description === null ? null : string(item.description, 'repository description'),
    topics: item.topics.map((topic: unknown) => string(topic, 'repository topic')),
    stars: integer(item.stargazersCount, 'stargazer count'),
  }
}

type WorkItemStatus = Pick<GitHubWorkItemExtraction, 'kind' | 'state'>
type WorkItem = WorkItemStatus & Pick<GitHubWorkItemExtraction, 'repository' | 'title' | 'author'> & { body: string }

function mergeTimestamp(value: unknown): Date | undefined {
  if (value === null || value === undefined) {
    return undefined
  }

  const input = string(value, 'merge timestamp')
  const dateTime = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/
  const timestamp = Date.parse(input)

  if (!dateTime.test(input) || !Number.isFinite(timestamp)) {
    invalid('merge timestamp')
  }

  const calendarDate = input.slice(0, 10)
  const midnight = new Date(calendarDate)

  if (!Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== calendarDate) {
    invalid('merge timestamp')
  }

  return new Date(timestamp)
}

function issueStatus(pullRequest: unknown, state: 'open' | 'closed'): WorkItemStatus {
  if (pullRequest === undefined) {
    return { kind: 'issue', state }
  }

  // The Issues API represents PRs with a nested pull_request object.
  const merge = mergeTimestamp(record(pullRequest, 'pull request metadata').mergedAt)

  return { kind: 'pullRequest', state: merge ? 'merged' : state }
}

function pullRequestStatus(merged: unknown, state: 'open' | 'closed'): WorkItemStatus {
  if (typeof merged !== 'boolean') {
    invalid('pull request merge flag')
  }

  return { kind: 'pullRequest', state: merged ? 'merged' : state }
}

export function parseWorkItem(text: string | undefined, reference: GitHubWorkItemReference): WorkItem {
  const item = record(parseJson(text ?? 'null'), 'issue or pull request data')
  const state = item.state

  if (state !== 'open' && state !== 'closed') {
    invalid('issue or pull request state')
  }

  const status =
    reference.kind === 'issue' ? issueStatus(item.pullRequest, state) : pullRequestStatus(item.merged, state)
  const reported = matchGitHubWorkItemUrl(string(item.htmlUrl, 'issue or pull request URL'))
  const number = integer(item.number, 'issue or pull request number')

  if (
    !reported ||
    reported.kind !== status.kind ||
    reported.number !== number ||
    number !== reference.number ||
    reported.repository.toLowerCase() !== reference.repository.toLowerCase()
  ) {
    invalid('issue or pull request identity')
  }

  const title = string(item.title, 'issue or pull request title').trim()

  if (!title) {
    invalid('issue or pull request title')
  }

  return {
    ...status,
    repository: reported.repository,
    title,
    author: author(item.user),
    body: item.body === null ? '' : string(item.body, 'issue or pull request body'),
  }
}

type CommentContent = Pick<GitHubComment, 'author' | 'path' | 'line'> & { body: string }

export function parseComment(
  text: string | undefined,
  kind: GitHubComment['kind'],
  expected: { id: string; parent: string },
): CommentContent {
  const item = record(parseJson(text ?? 'null'), 'comment data')
  const id = integer(item.id, 'comment ID')
  const parent = string(kind === 'review' ? item.pullRequestUrl : item.issueUrl, 'comment parent')

  if (String(id) !== expected.id || parent.toLowerCase() !== expected.parent.toLowerCase()) {
    throw new GitHubError('unavailable', 'The comment does not belong to the requested GitHub issue or pull request.')
  }

  const content: CommentContent = { body: string(item.body, 'comment body'), author: author(item.user) }

  if (kind === 'review') {
    const { path, line } = item

    if (path !== null && path !== undefined) {
      content.path = string(path, 'review comment file')
    }

    if (line !== null && line !== undefined) {
      content.line = integer(line, 'review comment line')
    }
  }

  return content
}
