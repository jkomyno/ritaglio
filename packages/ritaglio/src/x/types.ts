export type XPostType = 'post' | 'note' | 'article'

/** Content Ritaglio could not include in a post. */
export type XWarning =
  | 'unsafeLinkDropped'
  | 'unsafeMediaDropped'
  | 'unsupportedBlock'
  | 'unsupportedEntity'
  | 'transcriptUnavailable'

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

export interface XTranscriptSegment {
  /** Cue start in milliseconds on the video's caption timeline. */
  startMs: number
  durationMs: number
  text: string
}

export interface XTranscript {
  language?: string
  /** Whether X marks the caption track as auto-generated. */
  generated: boolean
  segments: XTranscriptSegment[]
  text: string
}

/** A post's image or video. Videos can include a poster and published captions. */
export interface XMedia {
  type: 'image' | 'video'
  url: string
  posterUrl?: string
  altText?: string
  transcript?: XTranscript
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
  /** An ISO 8601 UTC timestamp. Absent when X gives no date it can read. */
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
