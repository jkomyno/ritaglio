import {
  XToMarkdownError,
  type XContentAuthor,
  type XContentBlock,
  type XContentDocument,
  type XContentMedia,
  type XContentWarning,
  type XInlineMark,
  type XInlineSpan,
  type XPostReference,
} from './types'

const HTTPS_URL_CANDIDATE_RE = /https:\/\/[^\s<>"']+/giu
const URL_TRAILING_PUNCTUATION_RE = /[,.!?;:]+$/u

function trimUrlPunctuation(candidate: string): string {
  const pairs = new Map([
    [')', '('],
    [']', '['],
    ['}', '{'],
  ])

  let url = candidate

  while (url) {
    url = url.replace(URL_TRAILING_PUNCTUATION_RE, '')
    const closing = url.slice(-1)
    const opening = pairs.get(closing)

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

export function normalizeStatus(tweet: Record<string, unknown>, reference: XPostReference): XContentDocument {
  const author = normalizeAuthor(tweet.author, reference.handle)
  const warnings: XContentWarning[] = []
  const article = asRecord(tweet.article)
  const isArticle = Boolean(article && asRecord(article.content))
  const isNote = tweet.is_note_tweet === true
  const blocks: XContentBlock[] = []
  const media: XContentMedia[] = []

  if (isArticle && article) {
    normalizeArticle(article, blocks, media, warnings)
  } else {
    normalizePost(tweet, blocks, warnings)
    normalizeRootMedia(tweet, media, warnings)
  }

  const quote = normalizeQuote(tweet.quote, warnings)

  if (blocks.length === 0 && media.length === 0 && !quote) {
    throw new XToMarkdownError('unsupported_content', 'The post has no supported public content.')
  }

  const title = isArticle ? nonEmptyString(article?.title) : undefined
  const publishedAt = nonEmptyString(isArticle ? article?.created_at : tweet.created_at)
  const document: XContentDocument = {
    schemaVersion: 1,
    id: reference.id,
    kind: isArticle ? 'article' : isNote ? 'note' : 'post',
    canonicalUrl:
      /^[A-Za-z0-9_]{1,15}$/.test(author.handle) && author.handle !== 'unknown'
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
  blocks: XContentBlock[],
  media: XContentMedia[],
  warnings: XContentWarning[],
): void {
  const content = asRecord(article.content)
  const rawBlocks = Array.isArray(content?.blocks) ? content.blocks : []
  const entityMap = normalizeEntityMap(content?.entityMap)
  const mediaById = indexArticleMedia(article.media_entities, warnings)
  const cover = asRecord(article.cover_media)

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
            warnings.push('unsupported_entity')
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
          warnings.push('unsupported_entity')
        }
      } else {
        warnings.push('unsupported_entity')
      }

      continue
    }

    const normalizedType = normalizeBlockType(draftType)

    if (!normalizedType) {
      warnings.push('unsupported_block')
      continue
    }

    if (!text.trim()) {
      continue
    }

    const spans = normalizeSpans(text, block, entityMap, warnings)
    const normalizedBlock: XContentBlock = {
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

function normalizePost(tweet: Record<string, unknown>, blocks: XContentBlock[], warnings: XContentWarning[]): void {
  const rawText = asRecord(tweet.raw_text)
  const raw = stringValue(rawText?.text) ?? stringValue(tweet.raw_text)
  const formatted = nonEmptyString(tweet.text)
  const hasRichText = arrayOfRecords(rawText?.facets).some((facet) => facet.type === 'bold' || facet.type === 'italic')
  // FxEmbed expands links and removes attachment placeholders in its plain text.
  const text = hasRichText ? (raw ?? formatted) : (formatted ?? raw)

  if (!text) {
    return
  }

  const spans = normalizeFacets(text, text === raw ? rawText?.facets : [], warnings)
  const paragraphs = text.split(/\n{2,}/)

  let cursor = 0

  for (const paragraph of paragraphs) {
    const offset = text.indexOf(paragraph, cursor)
    const paragraphSpans = spans
      .filter((span) => span.offset >= offset && span.offset + span.length <= offset + paragraph.length)
      .map((span) => ({ ...span, offset: span.offset - offset }))
    const block: XContentBlock = {
      type: 'paragraph',
      text: paragraph,
    }

    if (paragraphSpans.length > 0) {
      block.spans = paragraphSpans
    }

    blocks.push(block)
    cursor = offset + paragraph.length
  }
}

function normalizeBlockType(type: string): {
  type: XContentBlock['type']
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
      return { type: 'ordered-list-item', list: true }
    case 'unordered-list-item':
      return { type: 'unordered-list-item', list: true }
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
  warnings: XContentWarning[],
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
        warnings.push('unsupported_entity')
      }

      continue
    }

    const url = safeHttpsUrl(asRecord(entity?.data)?.url, 'unsafe_link_dropped', warnings)

    if (url) {
      spans.push({ offset, length, url })
    }
  }

  return withInferredHttpsLinks(text, spans)
}

function normalizeFacets(text: string, rawFacets: unknown, warnings: XContentWarning[]): XInlineSpan[] {
  const spans: XInlineSpan[] = []

  for (const facet of arrayOfRecords(rawFacets)) {
    const type = stringValue(facet.type)?.toLowerCase()
    const indices = Array.isArray(facet.indices) ? facet.indices : []
    const start = numberValue(indices[0])
    const end = numberValue(indices[1])

    if (start === undefined || end === undefined || !validRange(text, start, end - start)) {
      continue
    }

    if (type === 'bold' || type === 'italic') {
      spans.push({ offset: start, length: end - start, marks: [type] })
      continue
    }

    if (type !== 'url') {
      continue
    }

    const original = asRecord(facet.original)
    const candidates = [
      facet.replacement,
      typeof facet.original === 'string' ? facet.original : undefined,
      original?.expanded_url,
      original?.url,
    ]
    const url = candidates.map((candidate) => safeHttpsUrl(candidate)).find(Boolean)

    if (url) {
      spans.push({ offset: start, length: end - start, url })
    } else if (candidates.some((candidate) => nonEmptyString(candidate))) {
      warnings.push('unsafe_link_dropped')
    }
  }

  return withInferredHttpsLinks(text, spans)
}

function withInferredHttpsLinks(text: string, spans: XInlineSpan[]): XInlineSpan[] {
  const inferred: XInlineSpan[] = []

  for (const match of text.matchAll(HTTPS_URL_CANDIDATE_RE)) {
    const matchedText = match[0]
    const linkText = trimUrlPunctuation(matchedText)
    const offset = match.index ?? 0
    const end = offset + linkText.length
    const overlapsKnownSpan = spans.some((span) => span.offset < end && span.offset + span.length > offset)

    if (!linkText || overlapsKnownSpan) {
      continue
    }

    const url = safeHttpsUrl(linkText)

    if (url) {
      inferred.push({ offset, length: linkText.length, url })
    }
  }

  return [...spans, ...inferred].toSorted((left, right) => left.offset - right.offset)
}

function normalizeRootMedia(tweet: Record<string, unknown>, media: XContentMedia[], warnings: XContentWarning[]): void {
  const container = asRecord(tweet.media)

  for (const item of arrayOfRecords(container?.all)) {
    const normalized = normalizeLooseMedia(item, warnings)

    if (normalized) {
      media.push(normalized)
    }
  }
}

function indexArticleMedia(rawMedia: unknown, warnings: XContentWarning[]): Map<string, XContentMedia> {
  const result = new Map<string, XContentMedia>()

  for (const item of arrayOfRecords(rawMedia)) {
    const normalized = normalizeArticleMedia(item, warnings)

    if (!normalized) {
      continue
    }

    for (const rawKey of [item.id, item.media_id, item.media_key]) {
      const key = stringValue(rawKey)

      if (key) {
        result.set(key, normalized)
      }
    }
  }

  return result
}

function normalizeArticleMedia(item: Record<string, unknown>, warnings: XContentWarning[]): XContentMedia | null {
  const info = asRecord(item.media_info)
  const typeName = stringValue(info?.__typename)?.toLowerCase() ?? ''

  if (typeName.includes('image')) {
    const url = safeHttpsUrl(info?.original_img_url, 'unsafe_media_dropped', warnings)

    if (!url) {
      return null
    }

    const image: XContentMedia = { type: 'image', url }
    const altText = findAltText(info ?? {}, item)

    if (altText) {
      image.altText = altText
    }

    return image
  }

  if (typeName.includes('video') || typeName.includes('gif')) {
    const videoInfo = asRecord(info?.video_info)
    const currentVariants = arrayOfRecords(videoInfo?.variants)
    const variants = (currentVariants.length > 0 ? currentVariants : arrayOfRecords(info?.variants))
      .filter((variant) => stringValue(variant.content_type) === 'video/mp4')
      .toSorted(
        (a, b) =>
          (numberValue(b.bitrate) ?? numberValue(b.bit_rate) ?? 0) -
          (numberValue(a.bitrate) ?? numberValue(a.bit_rate) ?? 0),
      )
    const url = variants.map((variant) => safeHttpsUrl(variant.url, 'unsafe_media_dropped', warnings)).find(Boolean)

    if (!url) {
      return null
    }

    const preview = asRecord(info?.preview_image)
    const posterUrl = safeHttpsUrl(
      info?.original_img_url ?? preview?.original_img_url,
      'unsafe_media_dropped',
      warnings,
    )
    const video: XContentMedia = { type: 'video', url }

    if (posterUrl) {
      video.posterUrl = posterUrl
    }

    const altText = findAltText(info ?? {}, item)

    if (altText) {
      video.altText = altText
    }

    return video
  }

  warnings.push('unsupported_entity')
  return null
}

function normalizeLooseMedia(item: Record<string, unknown>, warnings: XContentWarning[]): XContentMedia | null {
  const rawType = stringValue(item.type)?.toLowerCase() ?? ''

  if (!['photo', 'image', 'gif', 'video', 'animated_gif'].includes(rawType)) {
    warnings.push('unsupported_entity')
    return null
  }

  const type = rawType === 'photo' || rawType === 'image' ? 'image' : 'video'
  const url = safeHttpsUrl(item.url, 'unsafe_media_dropped', warnings)

  if (!url) {
    return null
  }

  const posterUrl =
    type === 'video' ? safeHttpsUrl(item.thumbnail_url ?? item.poster_url, 'unsafe_media_dropped', warnings) : undefined
  const normalized: XContentMedia = { type, url }

  if (posterUrl) {
    normalized.posterUrl = posterUrl
  }

  const altText = findAltText(item)

  if (altText) {
    normalized.altText = altText
  }

  return normalized
}

function normalizeQuote(rawQuote: unknown, warnings: XContentWarning[]): XContentDocument['quote'] | undefined {
  const quote = asRecord(rawQuote)
  const text = nonEmptyString(quote?.text)

  if (!quote) {
    return undefined
  }

  const media: XContentMedia[] = []

  normalizeRootMedia(quote, media, warnings)

  if (!text && !media.length) {
    return undefined
  }

  const author = normalizeAuthor(quote.author)
  const url = safeHttpsUrl(quote.url, 'unsafe_link_dropped', warnings)
  const normalized: NonNullable<XContentDocument['quote']> = {
    author,
    text: text ?? '',
    spans: withInferredHttpsLinks(text ?? '', []),
    media: deduplicateMedia(media),
  }

  if (url) {
    normalized.url = url
  }

  return normalized
}

function normalizeAuthor(rawAuthor: unknown, fallbackHandle?: string): XContentAuthor {
  const author = asRecord(rawAuthor)
  const handle = nonEmptyString(author?.screen_name) ?? fallbackHandle ?? 'unknown'
  const name = nonEmptyString(author?.name) ?? handle
  const avatarUrl = safeHttpsUrl(author?.avatar_url)
  const normalized: XContentAuthor = { name, handle }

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

function safeHttpsUrl(value: unknown, warning?: XContentWarning, warnings?: XContentWarning[]): string | undefined {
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

function deduplicateMedia(media: XContentMedia[]): XContentMedia[] {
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
  return records
    .map(
      (record) =>
        nonEmptyString(record.ext_alt_text) ?? nonEmptyString(record.altText) ?? nonEmptyString(record.alt_text),
    )
    .find(Boolean)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined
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
