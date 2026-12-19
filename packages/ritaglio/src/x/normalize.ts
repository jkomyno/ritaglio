import { dateToIso, parse } from '../internal/parse'
import { asRecord } from '../internal/record'
import { XError } from './error'
import { parseAttachments, parseBlockEntities, parseFacets, type Attachment, type Facet } from './payload'
import type { XAuthor, XBlock, XInlineMark, XInlineSpan, XMedia, XPost, XTarget, XWarning } from './types'

const HTTPS_URL_CANDIDATE_RE = /https:\/\/[^\s<>"']+/giu
const URL_TRAILING_PUNCTUATION_RE = /[,.!?;:]+$/u
const X_HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/
const BULLET_ITEM_RE = /^[ \t]*[-*+•][ \t]+(?=\S)/u
const NUMBERED_ITEM_RE = /^[ \t]*(\d{1,3})[.)][ \t]+(?=\S)/u
const WORD_CHARACTER_RE = /[\p{L}\p{N}\p{M}_@#$]/u

const CLOSING_PAIRS = new Map([
  [')', '('],
  [']', '['],
  ['}', '{'],
])

function trimUrlPunctuation(candidate: string): string {
  let url = candidate

  while (url) {
    url = url.replace(URL_TRAILING_PUNCTUATION_RE, '')
    const closing = url.slice(-1)
    const opening = CLOSING_PAIRS.get(closing)

    if (!opening) {
      break
    }

    let balance = 0

    for (const character of url) {
      if (character === opening) {
        balance++
      }

      if (character === closing) {
        balance--
      }
    }

    if (balance >= 0) {
      break
    }

    url = url.slice(0, -1)
  }

  return url
}

export function normalizeStatus(
  tweet: Record<string, unknown>,
  reference: XTarget,
  playlists?: Map<XMedia, string>,
): XPost {
  const author = normalizeAuthor(tweet.author, reference.handle)
  const warnings: XWarning[] = []
  const article = asRecord(tweet.article)
  const isArticle = Boolean(article && asRecord(article.content))
  const isNote = tweet.isNoteTweet === true
  const blocks: XBlock[] = []
  const media: XMedia[] = []

  if (isArticle && article) {
    normalizeArticle(article, blocks, media, warnings)
  } else {
    normalizePost(tweet, blocks, warnings)
    normalizeRootMedia(tweet, media, warnings, playlists)
  }

  const quote = normalizeQuote(tweet.quote, warnings, playlists)

  if (blocks.length === 0 && media.length === 0 && !quote) {
    throw new XError('unsupportedContent', 'The post has no supported public content.')
  }

  const title = isArticle ? nonEmptyString(article?.title) : undefined
  // FxEmbed writes posts' dates as "Tue Jul 28 12:00:00 +0000 2026" and articles' as ISO 8601.
  const published = parse(dateToIso, isArticle ? article?.createdAt : tweet.createdAt)
  const publishedAt = published.issues ? undefined : published.value
  const document: XPost = {
    id: reference.id,
    postType: isArticle ? 'article' : isNote ? 'note' : 'post',
    canonicalUrl:
      X_HANDLE_RE.test(author.handle) && author.handle !== 'unknown'
        ? 'https://x.com/' + author.handle + '/status/' + reference.id
        : reference.canonicalUrl,
    author,
    blocks,
    media: deduplicateMedia(media),
    warnings: [...new Set(warnings)],
  }

  if (title) {
    document.title = title
  }

  if (publishedAt) {
    document.publishedAt = publishedAt
  }

  if (quote) {
    document.quote = quote
  }

  return document
}

function normalizeArticle(
  article: Record<string, unknown>,
  blocks: XBlock[],
  media: XMedia[],
  warnings: XWarning[],
): void {
  const content = asRecord(article.content)
  const rawBlocks = Array.isArray(content?.blocks) ? content.blocks : []
  const entityMap = normalizeEntityMap(content?.entityMap)
  const mediaById = indexArticleMedia(article.mediaEntities, warnings)
  const cover = asRecord(article.coverMedia)

  if (cover) {
    const image = normalizeArticleMedia(cover, warnings)

    if (image) {
      media.push(image)
      blocks.push({ type: 'media', text: '', media: image })
    }
  }

  for (const rawBlock of rawBlocks) {
    const block = asRecord(rawBlock)

    if (!block) {
      continue
    }

    const draftType = stringValue(block.type) ?? 'unstyled'
    const text = stringValue(block.text) ?? ''
    const entityRanges = arrayOfRecords(block.entityRanges)

    if (draftType === 'atomic') {
      const entity = entityForRange(entityMap, entityRanges[0])
      const type = stringValue(entity?.type)
      const data = asRecord(entity?.data)

      if (type === 'MEDIA') {
        for (const item of arrayOfRecords(data?.mediaItems)) {
          const id = stringValue(item.mediaId) ?? stringValue(item.localMediaId)
          const referencedMedia = id ? mediaById.get(id) : undefined

          if (referencedMedia) {
            media.push(referencedMedia)
            blocks.push({ type: 'media', text: '', media: referencedMedia })
          } else {
            warnings.push('unsupportedEntity')
          }
        }
      } else if (type === 'TWEET' && typeof data?.tweetId === 'string' && /^\d+$/.test(data.tweetId)) {
        const url = 'https://x.com/i/status/' + data.tweetId

        blocks.push({ type: 'paragraph', text: url, spans: [{ offset: 0, length: url.length, url }] })
      } else if (type === 'MARKDOWN') {
        const markdown = nonEmptyString(data?.markdown)

        if (markdown) {
          const fenced = /^(`{3,})([\w+-]*)[^\S\n]*\n([\s\S]*?)\n\1$/.exec(markdown)

          blocks.push({ type: 'code', text: fenced?.[3] ?? markdown, language: fenced?.[2] })
        } else {
          warnings.push('unsupportedEntity')
        }
      } else {
        warnings.push('unsupportedEntity')
      }

      continue
    }

    const normalizedType = normalizeBlockType(draftType)

    if (!normalizedType) {
      warnings.push('unsupportedBlock')
      continue
    }

    if (!text.trim()) {
      continue
    }

    const spans = normalizeSpans(text, block, entityMap, warnings)
    const normalizedBlock: XBlock = {
      type: normalizedType.type,
      text,
    }

    if (normalizedType.level) {
      normalizedBlock.level = normalizedType.level
    }

    if (normalizedType.list) {
      normalizedBlock.depth = Math.min(16, Math.max(0, Math.trunc(numberValue(block.depth) ?? 0)))
    }

    if (spans.length > 0) {
      normalizedBlock.spans = spans
    }

    blocks.push(normalizedBlock)
  }
}

function normalizePost(tweet: Record<string, unknown>, blocks: XBlock[], warnings: XWarning[]): void {
  const body = postText(tweet, warnings)

  if (!body) {
    return
  }

  const { text, spans } = body

  for (const { type, start, end } of postPieces(text)) {
    // A list item starts after its marker, so a span over the whole line is clipped to the item instead of dropped.
    const pieceSpans = spans.flatMap((span) => {
      const from = Math.max(span.offset, start)
      const to = Math.min(span.offset + span.length, end)

      return to > from ? [{ ...span, offset: from - start, length: to - from }] : []
    })
    const block: XBlock = { type, text: text.slice(start, end) }

    if (pieceSpans.length > 0) {
      block.spans = pieceSpans
    }

    blocks.push(block)
  }
}

interface TextPiece {
  type: 'paragraph' | 'orderedListItem' | 'unorderedListItem'
  start: number
  end: number
}

// X posts are plain text, so an author writes a list as lines that start with a bullet or a number. A numbered line
// starts or continues a list only when it counts on from the line before, starting at 1, as a Markdown list does.
function postPieces(text: string): TextPiece[] {
  const pieces: TextPiece[] = []

  let paragraph: TextPiece | undefined
  let nextNumber = 1
  let lineStart = 0

  for (const line of text.split('\n')) {
    const lineEnd = lineStart + line.length
    const bullet = BULLET_ITEM_RE.exec(line)
    const numbered = NUMBERED_ITEM_RE.exec(line)
    const number = Number(numbered?.[1] ?? 0)
    const marker = bullet ?? (number === 1 || number === nextNumber ? numbered : null)

    if (marker) {
      paragraph = undefined
      pieces.push({
        type: bullet ? 'unorderedListItem' : 'orderedListItem',
        start: lineStart + marker[0].length,
        end: lineEnd,
      })
      nextNumber = bullet ? 1 : number + 1
    } else if (!line.trim()) {
      paragraph = undefined
    } else if (paragraph) {
      paragraph.end = lineEnd
      nextNumber = 1
    } else {
      paragraph = { type: 'paragraph', start: lineStart, end: lineEnd }
      pieces.push(paragraph)
      nextNumber = 1
    }

    lineStart = lineEnd + 1
  }

  return pieces
}

function normalizeBlockType(type: string): {
  type: XBlock['type']
  level?: 1 | 2 | 3
  list?: boolean
} | null {
  switch (type) {
    case 'unstyled':
    case 'paragraph':
      return { type: 'paragraph' }
    case 'header-one':
      return { type: 'heading', level: 1 }
    case 'header-two':
      return { type: 'heading', level: 2 }
    case 'header-three':
      return { type: 'heading', level: 3 }
    case 'ordered-list-item':
      return { type: 'orderedListItem', list: true }
    case 'unordered-list-item':
      return { type: 'unorderedListItem', list: true }
    case 'blockquote':
      return { type: 'blockquote' }
    case 'code-block':
      return { type: 'code' }
    default:
      return null
  }
}

function normalizeSpans(
  text: string,
  block: Record<string, unknown>,
  entityMap: Map<string, Record<string, unknown>>,
  warnings: XWarning[],
): XInlineSpan[] {
  const spans: XInlineSpan[] = []

  for (const range of arrayOfRecords(block.inlineStyleRanges)) {
    const offset = numberValue(range.offset)
    const length = numberValue(range.length)
    const style = styleMark(stringValue(range.style))

    if (offset !== undefined && length !== undefined && validRange(text, offset, length) && style) {
      spans.push({ offset, length, marks: [style] })
    }
  }

  for (const range of arrayOfRecords(block.entityRanges)) {
    const offset = numberValue(range.offset)
    const length = numberValue(range.length)

    if (offset === undefined || length === undefined || !validRange(text, offset, length)) {
      continue
    }

    const entity = entityForRange(entityMap, range)
    const type = stringValue(entity?.type)

    if (type !== 'LINK') {
      if (type && type !== 'MEDIA') {
        warnings.push('unsupportedEntity')
      }

      continue
    }

    const url = safeHttpsUrl(asRecord(entity?.data)?.url, 'unsafeLinkDropped', warnings)

    if (url) {
      spans.push({ offset, length, url })
    }
  }

  for (const entity of parseBlockEntities(block.data)) {
    const url = entityUrl(entity)

    if (url && validRange(text, entity.start, entity.end - entity.start)) {
      spans.push({ offset: entity.start, length: entity.end - entity.start, url })
    }
  }

  return withInferredHttpsLinks(text, spans)
}

/** A post's or quote's text, and its formatting and links. */
function postText(
  tweet: Record<string, unknown>,
  warnings: XWarning[],
  richText = true,
): { text: string; spans: XInlineSpan[] } | undefined {
  const rawText = asRecord(tweet.rawText)
  const raw = stringValue(rawText?.text) ?? stringValue(tweet.rawText)
  const formatted = nonEmptyString(tweet.text)
  const facets = parseFacets(rawText?.facets)
  const hasRichText = richText && facets.some((facet) => facet.type === 'bold' || facet.type === 'italic')
  // FxEmbed expands links and removes attachment placeholders in its plain text.
  const text = hasRichText ? (raw ?? formatted) : (formatted ?? raw)

  if (!text) {
    return undefined
  }

  const matching = text === raw ? facets : relocateEntities(raw ?? '', text, facets)

  return { text, spans: normalizeFacets(text, matching, warnings) }
}

// The plain text's offsets differ from the raw text's, but a mention, hashtag or cashtag reads the same in both, so
// each is found again after the one before it, as a whole word outside the expanded links.
function relocateEntities(raw: string, text: string, facets: Facet[]): Facet[] {
  const relocated: Facet[] = []
  const links = [...text.matchAll(HTTPS_URL_CANDIDATE_RE)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }))
  const standsAlone = (start: number, end: number) =>
    !WORD_CHARACTER_RE.test(text.charAt(start - 1)) &&
    !WORD_CHARACTER_RE.test(text.charAt(end)) &&
    !links.some((link) => link.start < end && start < link.end)

  let cursor = 0

  for (const facet of facets.toSorted((left, right) => left.start - right.start)) {
    const label = raw.slice(facet.start, facet.end)

    if (!entityUrl(facet) || !label) {
      continue
    }

    let start = text.indexOf(label, cursor)

    while (start >= 0 && !standsAlone(start, start + label.length)) {
      start = text.indexOf(label, start + 1)
    }

    if (start < 0) {
      continue
    }

    relocated.push({ ...facet, start, end: start + label.length })
    cursor = start + label.length
  }

  return relocated
}

function normalizeFacets(text: string, facets: Facet[], warnings: XWarning[]): XInlineSpan[] {
  const spans: XInlineSpan[] = []

  for (const facet of facets) {
    const { type, start, end } = facet

    if (!validRange(text, start, end - start)) {
      continue
    }

    if (type === 'bold' || type === 'italic') {
      spans.push({ offset: start, length: end - start, marks: [type] })
      continue
    }

    if (type === 'url') {
      const url = facet.urls.map((candidate) => safeHttpsUrl(candidate)).find(Boolean)

      if (url) {
        spans.push({ offset: start, length: end - start, url })
      } else if (facet.urls.length > 0) {
        warnings.push('unsafeLinkDropped')
      }

      continue
    }

    const url = entityUrl(facet)

    if (url) {
      spans.push({ offset: start, length: end - start, url })
    }
  }

  return withInferredHttpsLinks(text, spans)
}

/** Where X links a mention, hashtag or cashtag. */
function entityUrl({ type, value }: Facet): string | undefined {
  if (!value) {
    return undefined
  }

  switch (type) {
    case 'mention':
      return X_HANDLE_RE.test(value) ? 'https://x.com/' + value : undefined
    case 'hashtag':
      return 'https://x.com/hashtag/' + encodeURIComponent(value)
    case 'symbol':
      return 'https://x.com/search?q=' + encodeURIComponent('$' + value) + '&src=cashtag_click'
    default:
      return undefined
  }
}

function withInferredHttpsLinks(text: string, spans: XInlineSpan[]): XInlineSpan[] {
  const inferred: XInlineSpan[] = []
  const known = spans.toSorted((left, right) => left.offset - right.offset)

  let next = 0
  let reach = 0

  // Matches arrive in order and never overlap, so the known spans that start before each match's end only grow.
  for (const match of text.matchAll(HTTPS_URL_CANDIDATE_RE)) {
    const matchedText = match[0]
    const linkText = trimUrlPunctuation(matchedText)
    const offset = match.index ?? 0
    const end = offset + linkText.length

    for (let span = known[next]; span && span.offset < end; span = known[++next]) {
      reach = Math.max(reach, span.offset + span.length)
    }

    if (!linkText || reach > offset) {
      continue
    }

    const url = safeHttpsUrl(linkText)

    if (url) {
      inferred.push({ offset, length: linkText.length, url })
    }
  }

  return [...spans, ...inferred].toSorted((left, right) => left.offset - right.offset)
}

function normalizeRootMedia(
  tweet: Record<string, unknown>,
  media: XMedia[],
  warnings: XWarning[],
  playlists?: Map<XMedia, string>,
): void {
  for (const item of parseAttachments(tweet.media)) {
    const normalized = normalizeLooseMedia(item, warnings)

    if (normalized) {
      media.push(normalized)

      if (playlists && item.type === 'video') {
        const playlist = item.formats.find((format) => format?.container === 'm3u8')

        if (playlist) {
          playlists.set(normalized, playlist.url)
        }
      }
    }
  }
}

function indexArticleMedia(rawMedia: unknown, warnings: XWarning[]): Map<string, XMedia> {
  const result = new Map<string, XMedia>()

  for (const item of arrayOfRecords(rawMedia)) {
    const normalized = normalizeArticleMedia(item, warnings)

    if (!normalized) {
      continue
    }

    for (const rawKey of [item.id, item.mediaId, item.mediaKey]) {
      const key = stringValue(rawKey)

      if (key) {
        result.set(key, normalized)
      }
    }
  }

  return result
}

function normalizeArticleMedia(item: Record<string, unknown>, warnings: XWarning[]): XMedia | null {
  const info = asRecord(item.mediaInfo)
  const typeName = stringValue(info?.__typename)?.toLowerCase() ?? ''

  if (typeName.includes('image')) {
    const url = safeHttpsUrl(info?.originalImgUrl, 'unsafeMediaDropped', warnings)

    if (!url) {
      return null
    }

    const image: XMedia = { type: 'image', url }
    const altText = findAltText(info ?? {}, item)

    if (altText) {
      image.altText = altText
    }

    return image
  }

  if (typeName.includes('video') || typeName.includes('gif')) {
    const videoInfo = asRecord(info?.videoInfo)
    const currentVariants = arrayOfRecords(videoInfo?.variants)
    const variants = (currentVariants.length > 0 ? currentVariants : arrayOfRecords(info?.variants))
      .filter((variant) => stringValue(variant.contentType) === 'video/mp4')
      .toSorted(
        (a, b) =>
          (numberValue(b.bitrate) ?? numberValue(b.bitRate) ?? 0) -
          (numberValue(a.bitrate) ?? numberValue(a.bitRate) ?? 0),
      )
    const url = variants.map((variant) => safeHttpsUrl(variant.url, 'unsafeMediaDropped', warnings)).find(Boolean)

    if (!url) {
      return null
    }

    const preview = asRecord(info?.previewImage)
    const posterUrl = safeHttpsUrl(info?.originalImgUrl ?? preview?.originalImgUrl, 'unsafeMediaDropped', warnings)
    const video: XMedia = { type: 'video', url }

    if (posterUrl) {
      video.posterUrl = posterUrl
    }

    const altText = findAltText(info ?? {}, item)

    if (altText) {
      video.altText = altText
    }

    return video
  }

  warnings.push('unsupportedEntity')
  return null
}

function normalizeLooseMedia(item: Attachment, warnings: XWarning[]): XMedia | null {
  const rawType = item.type

  if (!['photo', 'image', 'gif', 'video', 'animated_gif'].includes(rawType)) {
    warnings.push('unsupportedEntity')
    return null
  }

  const type = rawType === 'photo' || rawType === 'image' ? 'image' : 'video'
  const url = safeHttpsUrl(item.url, 'unsafeMediaDropped', warnings)

  if (!url) {
    return null
  }

  const posterUrl =
    type === 'video' ? safeHttpsUrl(item.thumbnailUrl ?? item.posterUrl, 'unsafeMediaDropped', warnings) : undefined
  const normalized: XMedia = { type, url }

  if (posterUrl) {
    normalized.posterUrl = posterUrl
  }

  const altText = item.extAltText?.trim() || item.altText?.trim()

  if (altText) {
    normalized.altText = altText
  }

  return normalized
}

function normalizeQuote(
  rawQuote: unknown,
  warnings: XWarning[],
  playlists?: Map<XMedia, string>,
): XPost['quote'] | undefined {
  const quote = asRecord(rawQuote)

  if (!quote) {
    return undefined
  }

  // FxEmbed's quote text keeps its expanded links, so a quote never falls back to raw text for bold or italic.
  const body = postText(quote, warnings, false)
  const text = body?.text
  const media: XMedia[] = []

  normalizeRootMedia(quote, media, warnings, playlists)

  if (!text && !media.length) {
    return undefined
  }

  const author = normalizeAuthor(quote.author)
  const url = safeHttpsUrl(quote.url, 'unsafeLinkDropped', warnings)
  const normalized: NonNullable<XPost['quote']> = {
    author,
    text: text ?? '',
    spans: body?.spans ?? [],
    media: deduplicateMedia(media),
  }

  if (url) {
    normalized.url = url
  }

  return normalized
}

function normalizeAuthor(rawAuthor: unknown, fallbackHandle?: string): XAuthor {
  const author = asRecord(rawAuthor)
  const handle = nonEmptyString(author?.screenName) ?? fallbackHandle ?? 'unknown'
  const name = nonEmptyString(author?.name) ?? handle
  const avatarUrl = safeHttpsUrl(author?.avatarUrl)
  const normalized: XAuthor = { name, handle }

  if (avatarUrl) {
    normalized.avatarUrl = avatarUrl
  }

  return normalized
}

function normalizeEntityMap(value: unknown): Map<string, Record<string, unknown>> {
  const result = new Map<string, Record<string, unknown>>()
  const entries: Array<[string, unknown]> = Array.isArray(value)
    ? value.map((entity, index) => [String(index), entity])
    : Object.entries(asRecord(value) ?? {})

  for (const [key, rawEntity] of entries) {
    const wrapped = asRecord(rawEntity)
    const entity = asRecord(wrapped?.value) ?? wrapped

    if (entity) {
      result.set(stringValue(wrapped?.key) ?? key, entity)
    }
  }

  return result
}

function entityForRange(
  entityMap: Map<string, Record<string, unknown>>,
  range: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  const key = range?.key

  return typeof key === 'number' || typeof key === 'string' ? entityMap.get(String(key)) : undefined
}

function styleMark(style: string | undefined): XInlineMark | undefined {
  // Draft.js uses uppercase style names; FxEmbed v2 delivers them title-cased
  // ("Bold", "Italic"), so match case-insensitively.
  const normalized = style?.toUpperCase()

  if (normalized === 'BOLD') {
    return 'bold'
  }

  if (normalized === 'ITALIC') {
    return 'italic'
  }

  if (normalized === 'CODE' || normalized === 'MONOSPACE') {
    return 'code'
  }

  return undefined
}

function validRange(text: string, offset: number, length: number): boolean {
  return (
    Number.isInteger(offset) && Number.isInteger(length) && offset >= 0 && length > 0 && offset + length <= text.length
  )
}

function safeHttpsUrl(value: unknown, warning?: XWarning, warnings?: XWarning[]): string | undefined {
  const raw = nonEmptyString(value)

  if (!raw) {
    return undefined
  }

  try {
    const url = new URL(raw)

    if (url.protocol === 'https:' && !url.username && !url.password) {
      return url.toString()
    }
  } catch {
    // The caller records a bounded warning below.
  }

  if (warning && warnings) {
    warnings.push(warning)
  }

  return undefined
}

function deduplicateMedia(media: XMedia[]): XMedia[] {
  const seen = new Set<string>()

  return media.filter((item) => {
    const key = `${item.type}:${item.url}`

    if (seen.has(key)) {
      return false
    }

    seen.add(key)
    return true
  })
}

function findAltText(...records: Record<string, unknown>[]): string | undefined {
  return records.map((record) => nonEmptyString(record.extAltText) ?? nonEmptyString(record.altText)).find(Boolean)
}

function arrayOfRecords(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.map(asRecord).filter((item): item is Record<string, unknown> => Boolean(item))
    : []
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function nonEmptyString(value: unknown): string | undefined {
  const string = stringValue(value)?.trim()

  return string ? string : undefined
}

export function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}
