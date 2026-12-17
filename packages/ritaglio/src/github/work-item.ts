import { normalizeAuthorMarkdown } from '../internal/author-markdown'
import { escapeMarkdown } from '../internal/markdown'
import { credential } from '../internal/options'
import { runExtraction } from '../internal/request'
import { apiClient, GITHUB } from './api'
import { GitHubError } from './error'
import { parseComment, parseWorkItem } from './payload'
import { parseRepository } from './repository'
import { matchGitHubWorkItemUrl } from './url'

import type { ExtractionEnvelope } from '../internal/extraction'
import type { ExtractGitHubOptions } from './index'

/** One comment of an issue or pull request. A `review` comment belongs to a pull request's diff. */
export interface GitHubComment {
  kind: 'conversation' | 'review'
  id: string
  author: string | null
  url: string
  markdown: string
  /** File and current diff line, when a review comment has them. */
  path?: string
  line?: number
}

export interface GitHubWorkItemExtraction extends ExtractionEnvelope<'github'> {
  kind: 'issue' | 'pullRequest'
  repository: string
  number: number
  author: string | null
  state: 'open' | 'closed' | 'merged'
  /** The comment explicitly selected by the URL, when present. */
  comment?: GitHubComment
}

const JSON_TYPE = 'application/vnd.github+json'

async function readComment(
  get: ReturnType<typeof apiClient>,
  anchor: string,
  repository: string,
  number: number,
  canonicalUrl: string,
) {
  const review = anchor.startsWith('discussion_r')
  const kind = review ? 'review' : 'conversation'
  const route = review ? 'pulls' : 'issues'
  const id = anchor.slice(review ? 'discussion_r'.length : 'issuecomment-'.length)
  const base = '/repos/' + repository + '/' + route
  const { body, ...metadata } = parseComment(await get(base + '/comments/' + id, JSON_TYPE), kind, {
    id,
    parent: 'https://api.github.com' + base + '/' + number,
  })
  const url = canonicalUrl + '#' + anchor
  const content = normalizeAuthorMarkdown(body, { linkBase: canonicalUrl, imageBase: canonicalUrl })
  const comment: GitHubComment = {
    kind,
    id,
    ...metadata,
    url,
    markdown: content.markdown.trim(),
  }

  return { comment, links: content.links, images: content.images }
}

/** Extracts a public issue or pull request and the comment selected by its URL fragment. */
export async function extractGitHubWorkItem(
  input: string,
  options: ExtractGitHubOptions = {},
): Promise<GitHubWorkItemExtraction> {
  const reference = matchGitHubWorkItemUrl(input)

  if (!reference) {
    throw new GitHubError('invalidUrl', 'Expected a public GitHub issue or pull request URL.')
  }

  return runExtraction(GITHUB, options, async (session) => {
    const token = credential(options.env, 'GH_TOKEN', 'GITHUB_TOKEN')
    const get = apiClient(session, token)
    const { anchor, number } = reference
    const repository = token
      ? parseRepository(await get('/repos/' + reference.repository, JSON_TYPE, 'repository')).metadata.repository
      : reference.repository
    const route = reference.kind === 'pullRequest' ? 'pulls' : 'issues'
    const response = await get('/repos/' + repository + '/' + route + '/' + number, JSON_TYPE)
    const item = parseWorkItem(response, { ...reference, repository })
    const canonicalUrl =
      'https://github.com/' + item.repository + '/' + (item.kind === 'pullRequest' ? 'pull' : 'issues') + '/' + number
    const selected = anchor ? await readComment(get, anchor, item.repository, number, canonicalUrl) : undefined
    const body = normalizeAuthorMarkdown(item.body, { linkBase: canonicalUrl, imageBase: canonicalUrl })
    const comment = selected?.comment
    const blocks = ['# ' + escapeMarkdown(item.title), body.markdown.trim()]

    if (comment) {
      blocks.push('## Comment' + (comment.author ? ' by @' + escapeMarkdown(comment.author) : ''), comment.markdown)
    }

    return {
      source: 'github',
      kind: item.kind,
      repository: item.repository,
      number,
      author: item.author,
      state: item.state,
      title: item.title,
      canonicalUrl,
      citationUrl: comment?.url ?? canonicalUrl,
      markdown: blocks.filter(Boolean).join('\n\n') + '\n',
      links: [...new Set([...body.links, ...(selected?.links ?? [])])],
      images: [...new Set([...body.images, ...(selected?.images ?? [])])],
      ...(comment ? { comment } : {}),
    }
  })
}
