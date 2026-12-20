import type { JobBoard } from '../job/url'
import type { SourceId } from './options'

/** What a URL refers to, before any request. `key` stays the same across URL spellings of one document. */
export type UrlReference =
  | ArticleReference
  | ArxivReference
  | GitHubReference
  | GitHubWorkItemReference
  | HackerNewsReference
  | HuggingFaceReference
  | JobReference
  | RedditReference
  | XReference
  | YouTubeReference

export type UrlReferenceOf<S extends SourceId> = Extract<UrlReference, { source: S }>

export interface ArticleReference {
  source: 'article'
  /** `article:` and the URL without its fragment or tracking parameters such as `utm_source`. */
  key: string
  url: string
}

export interface ArxivReference {
  source: 'arxiv'
  /** `arxiv:2506.11992`, or `arxiv:2506.11992v2` for a pinned version. */
  key: string
  id: string
  version?: number
  abstractUrl: string
}

export interface GitHubReference {
  source: 'github'
  /** `github:` and the lowercased `owner/name`. */
  key: string
  repository: string
  kind?: never
}

export interface GitHubWorkItemReference {
  source: 'github'
  /** Lowercased repository, issue or PR path, and any selected comment fragment. */
  key: string
  repository: string
  kind: 'issue' | 'pullRequest'
  number: number
  anchor?: string
}

export interface HackerNewsReference {
  source: 'hackernews'
  /** `hackernews:` and the decimal item id. */
  key: string
  id: string
}

export interface HuggingFaceReference {
  source: 'huggingface'
  /** `huggingface:model:owner/name` or `huggingface:dataset:owner/name`. */
  key: string
  repoType: 'model' | 'dataset'
  id: string
}

export interface JobReference {
  source: 'job'
  /** `job:`, the board, and the posting's path on it, as `job:greenhouse:planetscale/4052805009`. */
  key: string
  url: string
  board: JobBoard
}

export interface RedditReference {
  source: 'reddit'
  /** `reddit:` and the lowercased base36 post id. */
  key: string
  id: string
}

export interface XReference {
  source: 'x'
  /** `x:` and the status id. */
  key: string
  id: string
  handle?: string
}

export interface YouTubeReference {
  source: 'youtube'
  /** `youtube:` and the 11-character video id, whose case matters. */
  key: string
  id: string
}
