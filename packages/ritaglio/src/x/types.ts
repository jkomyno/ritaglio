export type XContentKind = 'post' | 'note' | 'article'

export type XContentWarning =
  | 'unsafe_link_dropped'
  | 'unsafe_media_dropped'
  | 'unsupported_block'
  | 'unsupported_entity'

export interface XPostReference {
  id: string
  handle?: string
  canonicalUrl: string
}

export interface XContentAuthor {
  name: string
  handle: string
  avatarUrl?: string
}

export type XInlineMark = 'bold' | 'italic' | 'code'

export interface XInlineSpan {
  offset: number
  length: number
  marks?: XInlineMark[]
  url?: string
}

export interface XContentBlock {
  type: 'paragraph' | 'heading' | 'ordered-list-item' | 'unordered-list-item' | 'blockquote' | 'code' | 'media'
  text: string
  media?: XContentMedia
  depth?: number
  language?: string
  level?: 1 | 2 | 3
  spans?: XInlineSpan[]
}

export interface XContentMedia {
  type: 'image' | 'video'
  url: string
  posterUrl?: string
  altText?: string
}

export interface XQuotedContent {
  spans: XInlineSpan[]
  media: XContentMedia[]
  author: XContentAuthor
  text: string
  url?: string
}

export interface XContentDocument {
  schemaVersion: 1
  id: string
  kind: XContentKind
  canonicalUrl: string
  title?: string
  author: XContentAuthor
  publishedAt?: string
  blocks: XContentBlock[]
  media: XContentMedia[]
  quote?: XQuotedContent
  warnings: XContentWarning[]
}

export type XToMarkdownErrorCode =
  | 'invalid_url'
  | 'content_unavailable'
  | 'unsupported_content'
  | 'upstream_rate_limited'
  | 'upstream_timeout'
  | 'upstream_unavailable'

export class XToMarkdownError extends Error {
  constructor(
    public readonly code: XToMarkdownErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'XToMarkdownError'
  }
}
