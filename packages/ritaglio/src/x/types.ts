export type XPostType = 'post' | 'note' | 'article'

export type XWarning = 'unsafeLinkDropped' | 'unsafeMediaDropped' | 'unsupportedBlock' | 'unsupportedEntity'

export interface XAuthor {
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

export interface XBlock {
  type: 'paragraph' | 'heading' | 'orderedListItem' | 'unorderedListItem' | 'blockquote' | 'code' | 'media'
  text: string
  media?: XMedia
  depth?: number
  language?: string
  level?: 1 | 2 | 3
  spans?: XInlineSpan[]
}

export interface XMedia {
  type: 'image' | 'video'
  url: string
  posterUrl?: string
  altText?: string
}

export interface XQuote {
  spans: XInlineSpan[]
  media: XMedia[]
  author: XAuthor
  text: string
  url?: string
}

/** One post of an extraction: the root post or a same-author reply. */
export interface XPost {
  id: string
  postType: XPostType
  canonicalUrl: string
  title?: string
  author: XAuthor
  publishedAt?: string
  blocks: XBlock[]
  media: XMedia[]
  quote?: XQuote
  warnings: XWarning[]
}

/** The post a status response is normalized for. */
export interface XTarget {
  id: string
  handle?: string
  canonicalUrl: string
}
