import { array, object, parse, string, transform, withDefault, type Schema } from '../internal/parse'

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
