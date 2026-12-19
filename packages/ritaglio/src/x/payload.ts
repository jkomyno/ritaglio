import { array, number, object, parse, string, transform, unknown, withDefault, type Schema } from '../internal/parse'

interface Format {
  container: string
  url: string
}

export interface Attachment {
  type: string
  url: string | undefined
  thumbnailUrl: string | undefined
  posterUrl: string | undefined
  extAltText: string | undefined
  altText: string | undefined
  formats: (Format | undefined)[]
}

const optionalString = withDefault(string, undefined)
const format = object({ container: string, url: string })

const attachment: Schema<Attachment> = object({
  type: withDefault(
    transform(string, (type) => type.toLowerCase()),
    '',
  ),
  url: optionalString,
  thumbnailUrl: optionalString,
  posterUrl: optionalString,
  extAltText: optionalString,
  altText: optionalString,
  formats: withDefault(array(withDefault(format, undefined)), []),
})

const attachments = transform(array(withDefault(attachment, undefined)), (items) =>
  items.filter((item): item is Attachment => item !== undefined),
)
const media = object({ all: withDefault(attachments, []) })

export function parseAttachments(value: unknown): Attachment[] {
  const result = parse(media, value)

  return result.issues ? [] : result.value.all
}

/** A range of a post's raw text that X formats or links: `start` and `end` are offsets into that text. */
export interface Facet {
  type: string
  start: number
  end: number
  /** A mention's handle, a hashtag or a cashtag, without its `@`, `#` or `$`. */
  value: string | undefined
  /** A link's destinations, most expanded first. */
  urls: string[]
}

const indices = transform(array(number), ([start, end]) =>
  start !== undefined && end !== undefined && start <= end ? { start, end } : undefined,
)
const linkTarget = object({ expandedUrl: optionalString, url: optionalString })

// FxEmbed writes `original` as a handle, tag or short link, or as an object holding the link.
const facet: Schema<Facet> = transform(
  object({
    type: withDefault(
      transform(string, (type) => type.toLowerCase()),
      '',
    ),
    indices,
    replacement: optionalString,
    original: unknown,
  }),
  ({ type, indices: { start, end }, replacement, original }) => {
    const text = parse(string, original)
    const target = parse(linkTarget, original)
    const value = text.issues ? undefined : text.value
    const urls = [replacement, value, target.value?.expandedUrl, target.value?.url].filter((url): url is string =>
      Boolean(url),
    )

    return { type, start, end, value, urls }
  },
)

const facets = withDefault(
  transform(array(withDefault(facet, undefined)), (items) => items.filter((item): item is Facet => item !== undefined)),
  [],
)

export function parseFacets(value: unknown): Facet[] {
  const result = parse(facets, value)

  return result.issues ? [] : result.value
}

const blockEntity = object({ fromIndex: number, toIndex: number, text: string })
const blockEntities = withDefault(array(withDefault(blockEntity, undefined)), [])
const blockData = object({ mentions: blockEntities, hashtags: blockEntities, cashtags: blockEntities })

/** The mentions, hashtags and cashtags X lists in an article block's `data`, as facets of the block's text. */
export function parseBlockEntities(value: unknown): Facet[] {
  const result = parse(blockData, value)

  if (result.issues) {
    return []
  }

  const { mentions, hashtags, cashtags } = result.value
  const kinds: Array<[string, typeof mentions]> = [
    ['mention', mentions],
    ['hashtag', hashtags],
    ['symbol', cashtags],
  ]

  return kinds.flatMap(([type, entities]) =>
    entities.flatMap((entity) =>
      entity ? [{ type, start: entity.fromIndex, end: entity.toIndex, value: entity.text, urls: [] }] : [],
    ),
  )
}
