import { escapeMarkdown, formatDestination } from './markdown'
import { webUrl } from './url'

/** Renders an HTML fragment as Markdown, resolving relative links and images against their bases. */
export type HtmlRenderer = (
  html: string,
  bases: { readonly linkBase: string; readonly imageBase: string },
) => { markdown: string; links: string[]; images: string[] }

export interface AuthorMarkdownOptions {
  /** Base for relative link destinations. */
  readonly linkBase: string
  /** Base for relative image destinations. */
  readonly imageBase: string
  /** Renders HTML blocks and inline tags. Without it, raw HTML is escaped so it shows as text. */
  readonly renderHtml?: HtmlRenderer | undefined
  /** Reports bare URLs in `links`, for a provider that turns them into links. Their text stays as written. */
  readonly bareLinks?: boolean | undefined
}

export interface AuthorMarkdown {
  markdown: string
  links: string[]
  images: string[]
}

interface Context {
  readonly options: AuthorMarkdownOptions
  readonly links: Set<string>
  readonly images: Set<string>
  /** Labels that reference images use, so their definitions count as images. */
  readonly imageLabels: ReadonlySet<string>
  /** Characters link-text scans may still read. Past it, an opening bracket is escaped instead of scanned. */
  budget: number
}

/** One text being normalized inline, with the positions its scans look up. */
interface Inline {
  readonly text: string
  /** Maximal backtick runs by length, in order. */
  readonly runs: Map<number, { index: number }[]>
  /** Closing anchor tags, in order. */
  readonly anchorCloses: { index: number; length: number }[]
}

interface Fence {
  readonly marker: string
  readonly length: number
  readonly indent: number
}

const FENCE_OPEN = /^( {0,3})(`{3,}|~{3,})(.*)$/
const FENCE_CLOSE = /^( {0,3})(`{3,}|~{3,})[ \t]*$/
// CommonMark HTML block start conditions 1 to 6. The rest of each block's first line is irrelevant.
const RAW_BLOCK = /^ {0,3}<(script|pre|style|textarea)(?=[\s>]|$)/i
const COMMENT_BLOCK = /^ {0,3}<!--/
const INSTRUCTION_BLOCK = /^ {0,3}<\?/
const TAG_BLOCK = /^ {0,3}<\/?([A-Za-z][A-Za-z0-9-]*)(?=[\s/>]|$)/
const BLOCK_TAGS = new Set(
  (
    'address article aside base basefont blockquote body caption center col colgroup dd details dialog dir div dl dt ' +
    'fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hr html iframe legend li link ' +
    'main menu menuitem nav noframes ol optgroup option p param search section summary table tbody td tfoot th thead ' +
    'title tr track ul'
  ).split(' '),
)
/** The block quote and list markers that can open a container before a link reference definition. */
const CONTAINER = /^(?:[ \t]*(?:>|[-+*](?=[ \t])|\d{1,9}[.)](?=[ \t]))[ \t]?)+/
const DEFINITION =
  /^([ \t]{0,3}\[(?:[^\\\]]|\\.){1,999}\]:)([ \t]*\n?[ \t]*)(<[^<>\n]*>|[^\s<]\S*)((?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?[ \t]*)$/
/** A reference image: `![alt][label]`, `![label][]`, or `![label]`. */
const IMAGE_REFERENCE = /!\[((?:[^\\[\]]|\\.)*)\](?:\[((?:[^\\[\]]|\\.)*)\])?(?!\()/g
const BARE_URL = /(?<![\w/])https?:\/\/[^\s<|]+/gi
const SPECIAL = /[\\`![\]<]/g
const ESCAPABLE = /^[!-/:-@[-`{-~]$/
const AUTOLINK = /^<([A-Za-z][A-Za-z0-9+.-]{1,31}):[^\s<>]*>/
const TAG = /^<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:\s[^<>]*)?)>/
const ATTRIBUTE = /([^\s"'=<>`/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
const REMOVED_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template', 'svg'])
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }

/**
 * Normalizes Markdown an author wrote so that, outside code, it contains no raw HTML, and every link or image
 * destination is an absolute http(s) URL without userinfo. Code passes through untouched. Indented code blocks are
 * not detected, so their text is normalized like prose.
 */
export function normalizeAuthorMarkdown(source: string, options: AuthorMarkdownOptions): AuthorMarkdown {
  const context: Context = {
    options,
    links: new Set(),
    images: new Set(),
    imageLabels: new Set([...source.matchAll(IMAGE_REFERENCE)].map(([, alt = '', label]) => labelKey(label || alt))),
    budget: 64 * source.length + 65_536,
  }
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []

  let paragraph: string[] = []

  const flush = () => {
    const normalized = paragraph.length ? normalizeParagraph(paragraph, context) : undefined

    if (normalized !== undefined) {
      out.push(normalized)
    }

    paragraph = []
  }

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? ''
    const fence = openFence(line)

    if (fence) {
      flush()
      out.push(line)

      while (++index < lines.length) {
        const inner = lines[index] ?? ''

        // A shallower line ends a fence that opened inside a list item. Treating it as prose is the safe reading.
        if (inner.trim() && indentation(inner) < fence.indent) {
          index--
          break
        }

        out.push(inner)

        if (closesFence(inner, fence)) {
          break
        }
      }

      continue
    }

    if (!line.trim()) {
      flush()
      out.push(line)
      continue
    }

    const render = options.renderHtml

    if (render && startsHtmlBlock(line)) {
      flush()

      const block = [line]
      const end = htmlBlockEnd(line)

      // Raw, comment and instruction blocks run to their closing marker. Other blocks stop at a blank line.
      while (index + 1 < lines.length && (end ? !end(block.at(-1) ?? '') : !!lines[index + 1]?.trim())) {
        block.push(lines[++index] ?? '')
      }

      out.push(renderBlock(block.join('\n'), render, context))
      continue
    }

    paragraph.push(line)
  }

  flush()

  return { markdown: out.join('\n'), links: [...context.links], images: [...context.images] }
}

/** Labels match without regard to case or the amount of whitespace. */
function labelKey(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase()
}

function indentation(line: string): number {
  return line.length - line.trimStart().length
}

function openFence(line: string): Fence | undefined {
  const match = FENCE_OPEN.exec(line)
  const marker = match?.[2]

  // A backtick fence's info string cannot contain a backtick.
  if (!match || !marker || (marker.startsWith('`') && match[3]?.includes('`'))) {
    return undefined
  }

  return { marker: marker[0] ?? '`', length: marker.length, indent: match[1]?.length ?? 0 }
}

function closesFence(line: string, fence: Fence): boolean {
  const marker = FENCE_CLOSE.exec(line)?.[2]

  return !!marker && marker.startsWith(fence.marker) && marker.length >= fence.length
}

function startsHtmlBlock(line: string): boolean {
  const tag = TAG_BLOCK.exec(line)?.[1]?.toLowerCase()

  return (
    RAW_BLOCK.test(line) || COMMENT_BLOCK.test(line) || INSTRUCTION_BLOCK.test(line) || (!!tag && BLOCK_TAGS.has(tag))
  )
}

/** Whether a line ends the HTML block that `first` opens. Undefined for blocks that end before the next blank line. */
function htmlBlockEnd(first: string): ((line: string) => boolean) | undefined {
  if (RAW_BLOCK.test(first)) {
    return (line) => /<\/(?:script|pre|style|textarea)>/i.test(line)
  }

  if (COMMENT_BLOCK.test(first)) {
    return (line) => line.includes('-->')
  }

  if (INSTRUCTION_BLOCK.test(first)) {
    return (line) => line.includes('?>')
  }

  return undefined
}

function renderBlock(html: string, render: HtmlRenderer, context: Context): string {
  const { linkBase, imageBase } = context.options
  const rendered = render(html, { linkBase, imageBase })

  for (const link of rendered.links) {
    context.links.add(link)
  }

  for (const image of rendered.images) {
    context.images.add(image)
  }

  return rendered.markdown ? '\n' + rendered.markdown + '\n' : ''
}

/** The paragraph normalized, or undefined when only removed definitions made it up. */
function normalizeParagraph(lines: string[], context: Context): string | undefined {
  const kept: string[] = []

  let definitions = true

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? ''
    const container = CONTAINER.exec(line)?.[0] ?? ''

    if (!definitions && !container) {
      kept.push(line)
      continue
    }

    // A destination may sit on the line after the label.
    const next = lines[index + 1]
    const joined = /\]:[ \t]*$/.test(line) && next !== undefined ? line + '\n' + next : line
    const definition = DEFINITION.exec(joined.slice(container.length))

    if (!definition) {
      definitions = false
      kept.push(line)
      continue
    }

    if (joined !== line) {
      index++
    }

    const [, label = '', space = '', raw = '', rest = ''] = definition
    const image = context.imageLabels.has(labelKey(label.trim().slice(1, -2)))
    const { linkBase, imageBase } = context.options
    const url = webUrl(unescape(raw.startsWith('<') ? raw.slice(1, -1) : raw), image ? imageBase : linkBase)

    if (url) {
      ;(image ? context.images : context.links).add(url)
      kept.push(container + label + space.replace(/\n[ \t]*/, ' ') + formatDestination(url) + rest)
    }
  }

  return kept.length ? normalizeInline(kept.join('\n'), context) : undefined
}

function normalizeInline(text: string, context: Context): string {
  const runs = new Map<number, { index: number }[]>()

  for (const match of text.matchAll(/`+/g)) {
    const starts = runs.get(match[0].length) ?? []

    starts.push({ index: match.index })
    runs.set(match[0].length, starts)
  }

  const anchorCloses = [...text.matchAll(/<\/a\s*>/gi)].map((match) => ({
    index: match.index,
    length: match[0].length,
  }))
  const inline: Inline = { text, runs, anchorCloses }
  const out: string[] = []

  let index = 0

  while (index < text.length) {
    SPECIAL.lastIndex = index
    const found = SPECIAL.exec(text)
    const plain = text.slice(index, found?.index)

    addBareLinks(plain, context)
    out.push(plain)

    if (!found) {
      break
    }

    index = found.index

    const [next, end] = special(inline, index, context)

    out.push(next)
    index = end
  }

  return out.join('')
}

function addBareLinks(text: string, context: Context): void {
  if (!context.options.bareLinks) {
    return
  }

  for (const [match] of text.matchAll(BARE_URL)) {
    // Punctuation after a URL belongs to the sentence, and so does a parenthesis the URL does not open.
    const url = webUrl(unescape(match.replace(match.includes('(') ? /[?!.,:;*_~'"]+$/ : /[?!.,:;*_~'")]+$/, '')))

    if (url) {
      context.links.add(url)
    }
  }
}

/** Handles the construct at `text[start]`, one of the characters in SPECIAL. Returns the output and where to resume. */
function special(inline: Inline, start: number, context: Context): [string, number] {
  const { text } = inline
  const character = text[start]

  if (character === '\\') {
    return ESCAPABLE.test(text[start + 1] ?? '') ? [text.slice(start, start + 2), start + 2] : ['\\', start + 1]
  }

  if (character === '`') {
    const run = backtickRun(text, start)
    const close = closingRun(inline, start + run, run)

    return close === -1 ? [text.slice(start, start + run), start + run] : [text.slice(start, close + run), close + run]
  }

  if (character === ']') {
    // Once scanning stops, no bracket may close a link either.
    return [context.budget < 0 ? '\\]' : ']', start + 1]
  }

  if (character === '!' || character === '[') {
    const image = character === '!'
    const open = start + (image ? 1 : 0)
    const link = text[open] === '[' ? parseLink(inline, open, context) : undefined

    if (link === 'exhausted') {
      // Unscanned, the bracket could still open a link to an unchecked destination. Escaped, it cannot.
      return [image ? '!\\[' : '\\[', open + 1]
    }

    if (!link) {
      return [character, start + 1]
    }

    return [image ? renderImage(link, context) : renderLink(link, context), link.end]
  }

  return angle(inline, start, context)
}

function backtickRun(text: string, start: number): number {
  let end = start

  while (text[end] === '`') {
    end++
  }

  return end - start
}

/** The start of the first maximal backtick run of exactly `length` at or after `from`, or -1. */
function closingRun(inline: Inline, from: number, length: number): number {
  const starts = inline.runs.get(length) ?? []

  return starts[firstAtOrAfter(starts, from)]?.index ?? -1
}

/** The position in `sorted` of its first entry whose index is at least `from`. */
function firstAtOrAfter(sorted: readonly { readonly index: number }[], from: number): number {
  let low = 0
  let high = sorted.length

  while (low < high) {
    const middle = (low + high) >>> 1

    if ((sorted[middle]?.index ?? Infinity) < from) {
      low = middle + 1
    } else {
      high = middle
    }
  }

  return low
}

interface Link {
  readonly label: string
  readonly destination: string
  readonly title: string
  readonly end: number
}

/** Parses an inline link or image body starting at the `[`, or returns undefined when there is none. */
function parseLink(inline: Inline, open: number, context: Context): Link | undefined | 'exhausted' {
  const { text } = inline

  let depth = 0
  let index = open
  let close = -1

  while (index < text.length && close === -1) {
    const character = text[index]

    if (--context.budget < 0) {
      return 'exhausted'
    }

    if (character === '\\') {
      index += 2
    } else if (character === '`') {
      const run = backtickRun(text, index)
      const end = closingRun(inline, index + run, run)

      index = end === -1 ? index + run : end + run
    } else {
      if (character === '[') {
        depth++
      } else if (character === ']' && --depth === 0) {
        close = index
      }

      index++
    }
  }

  if (close === -1 || text[close + 1] !== '(') {
    return undefined
  }

  const body =
    /^\(\s*(?:<([^<>\n]*)>|((?:[^\s()\\]|\\.|\((?:[^\s()\\]|\\.)*\))*))(?:\s+("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^()\\]|\\.)*\)))?\s*\)/s.exec(
      text.slice(close + 1),
    )

  if (!body) {
    return undefined
  }

  return {
    label: text.slice(open + 1, close),
    destination: unescape(body[1] ?? body[2] ?? ''),
    title: body[3] ?? '',
    end: close + 1 + body[0].length,
  }
}

function renderLink(link: Link, context: Context): string {
  const label = normalizeInline(link.label, context)
  const url = link.destination ? webUrl(link.destination, context.options.linkBase) : undefined

  if (!url) {
    return label
  }

  context.links.add(url)
  return '[' + label + '](' + formatDestination(url) + (link.title ? ' ' + link.title : '') + ')'
}

function renderImage(link: Link, context: Context): string {
  const alt = normalizeInline(link.label, context)
  const url = link.destination ? webUrl(link.destination, context.options.imageBase) : undefined

  if (!url) {
    return alt
  }

  context.images.add(url)
  return '![' + alt + '](' + formatDestination(url) + (link.title ? ' ' + link.title : '') + ')'
}

/** Handles a `<`: an autolink, a comment, a tag, or a plain character. */
function angle(inline: Inline, start: number, context: Context): [string, number] {
  const { text } = inline
  const rest = text.slice(start, start + 4096)
  const autolink = AUTOLINK.exec(rest)

  if (autolink) {
    const url = /^https?$/i.test(autolink[1] ?? '') ? webUrl(autolink[0].slice(1, -1)) : undefined

    if (url) {
      // A reference image's definition is written with an autolink-shaped destination.
      if (!context.images.has(url)) {
        context.links.add(url)
      }

      return [autolink[0], start + autolink[0].length]
    }

    return ['&lt;', start + 1]
  }

  const render = context.options.renderHtml

  if (rest.startsWith('<!--')) {
    const end = text.indexOf('-->', start + 4)

    return render ? ['', end === -1 ? text.length : end + 3] : ['&lt;', start + 1]
  }

  const tag = TAG.exec(rest)

  if (tag && render) {
    return convertTag(inline, start, tag, context)
  }

  // Anything that could open HTML is escaped. A `<` before a space or a digit is plain text.
  return [/^<[A-Za-z/!?]/.test(rest) ? '&lt;' : '<', start + 1]
}

function convertTag(inline: Inline, start: number, tag: RegExpExecArray, context: Context): [string, number] {
  const { text } = inline
  const [whole, closing, rawName = '', rawAttributes = ''] = tag
  const name = rawName.toLowerCase()
  const end = start + whole.length

  if (REMOVED_WITH_CONTENT.has(name)) {
    if (closing) {
      return ['', end]
    }

    const close = new RegExp('</' + name + '\\s*>', 'i').exec(text.slice(end))

    return ['', close ? end + close.index + close[0].length : text.length]
  }

  if (name === 'img') {
    const attributes = parseAttributes(rawAttributes)
    const src = attributes.get('src')
    const url = src ? webUrl(src, context.options.imageBase) : undefined

    if (!url || closing) {
      return ['', end]
    }

    context.images.add(url)
    return ['![' + escapeMarkdown(attributes.get('alt') ?? '') + '](' + formatDestination(url) + ')', end]
  }

  if (name === 'a') {
    const close = closing ? undefined : inline.anchorCloses[firstAtOrAfter(inline.anchorCloses, end)]

    if (!close) {
      return ['', end]
    }

    const href = parseAttributes(rawAttributes).get('href')
    const url = href ? webUrl(href, context.options.linkBase) : undefined
    const label = normalizeInline(text.slice(end, close.index), context).trim()
    const after = close.index + close.length

    if (!url) {
      return [label, after]
    }

    context.links.add(url)
    return ['[' + (label || escapeMarkdown(url)) + '](' + formatDestination(url) + ')', after]
  }

  if (name === 'br') {
    const lineStart = text.lastIndexOf('\n', start - 1) + 1
    const following = /^[ \t]*(\n|$)/.exec(text.slice(end))

    if (text.slice(lineStart).trimStart().startsWith('|')) {
      return [' ', end]
    }

    return [following ? (following[1] ? '\\' : '') : '\\\n', end]
  }

  if (name === 'b' || name === 'strong') {
    return ['**', end]
  }

  if (name === 'i' || name === 'em') {
    return ['*', end]
  }

  return ['', end]
}

function parseAttributes(raw: string): Map<string, string> {
  const attributes = new Map<string, string>()

  for (const match of raw.matchAll(ATTRIBUTE)) {
    const name = match[1]?.toLowerCase()

    if (name && !attributes.has(name)) {
      attributes.set(name, decodeEntities(match[2] ?? match[3] ?? match[4] ?? ''))
    }
  }

  return attributes
}

/** Removes backslash escapes and decodes character references, as CommonMark does for destinations. */
function unescape(value: string): string {
  return decodeEntities(value.replace(/\\([!-/:-@[-`{-~])/g, '$1'))
}

function decodeEntities(value: string): string {
  return value.replace(/&(?:#(\d{1,7})|#[xX]([\da-fA-F]{1,6})|([A-Za-z]+));/g, (entity, decimal, hex, named) => {
    const code = decimal ? Number(decimal) : hex ? Number.parseInt(String(hex), 16) : undefined

    if (code !== undefined) {
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd'
    }

    return ENTITIES[String(named).toLowerCase()] ?? entity
  })
}
