export type XPostType = 'post' | 'note' | 'article'

/** Content Ritaglio dropped from a post: an unsafe link or media URL, or a block or entity it does not support. */
export type XWarning = 'unsafeLinkDropped' | 'unsafeMediaDropped' | 'unsupportedBlock' | 'unsupportedEntity'

export interface XAuthor {
  name: string
  handle: string
  avatarUrl?: string
}

export type XInlineMark = 'bold' | 'italic' | 'code'

/** A range of a block's `text`, from `offset` for `length` characters, that is formatted or linked. */
export interface XInlineSpan {
  offset: number
  length: number
  marks?: XInlineMark[]
  url?: string
}

/** One block of a post's content. `spans` marks inline formatting and links in `text`. */
export interface XBlock {
  type: 'paragraph' | 'heading' | 'orderedListItem' | 'unorderedListItem' | 'blockquote' | 'code' | 'media'
  text: string
  media?: XMedia
  depth?: number
  language?: string
  level?: 1 | 2 | 3
  spans?: XInlineSpan[]
}

/** An image or a video attached to a post. A video has a direct link and, when there is one, a poster image. */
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
