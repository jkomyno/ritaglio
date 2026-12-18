import { XError } from './error'
import { readVideoTranscript } from './captions'
import { serializeXContent } from './markdown'
import { parseJson } from '../internal/json'
import { asRecord } from '../internal/record'
import { runExtraction, type ReadRequest, type Session, type Source } from '../internal/request'
import { normalizeStatus } from './normalize'
import { selfReplies } from './thread'
import { matchXUrl } from './url'

import type { ExtractionEnvelope } from '../internal/extraction'
import type { CommonOptions } from '../internal/options'
import type { XMedia, XPost } from './types'

export { XError, X_ERROR_CODES, type XErrorCode } from './error'
export { listXPosts, type ListXPostsOptions, type XPostSummary } from './feed'
export type {
  XAuthor,
  XBlock,
  XInlineMark,
  XInlineSpan,
  XMedia,
  XPost,
  XPostType,
  XQuote,
  XTranscript,
  XTranscriptSegment,
  XWarning,
} from './types'

/** Settings for `ritaglio/x`. `ExtractOptions` accepts them under `x`. */
export interface XSettings {
  /** `thread`, the default, also returns the author's own replies. `post` returns the requested post only. */
  readonly mode?: 'thread' | 'post' | undefined
  /**
   * Default `true`: each video's published captions are read into its `transcript` and into `markdown`, with extra
   * requests for each video. `false` skips them, so an extraction makes one request.
   */
  readonly transcripts?: boolean | undefined
}

export interface ExtractXOptions extends CommonOptions, XSettings {}

/** An X post, article, or thread. `markdown` holds every post in order, each with its source link. */
export interface XExtraction extends ExtractionEnvelope<'x'> {
  /** The root post first. Never empty. */
  posts: [XPost, ...XPost[]]
  thread: 'returned' | 'unavailable' | 'notRequested'
  /** Same-author replies skipped because they had nothing Ritaglio can render. */
  skippedPostIds: string[]
}

const FXEMBED: Source = { name: 'FxEmbed', error: XError }
// Article entities are keyed by their entity IDs.
const FXEMBED_JSON = { maps: new Set(['entityMap']) }
const UNAVAILABLE = new Set([401, 403, 404, 410])
const POST: ReadRequest = {
  accept: 'application/json',
  contentTypes: ['application/json'],
  maxBytes: 2 * 1024 * 1024,
  // FxEmbed answers 401 and 403 for protected or suspended accounts: the post is not public.
  reject: ({ status }) =>
    UNAVAILABLE.has(status) ? new XError('unavailable', 'The public post is unavailable.', { status }) : undefined,
}
const TITLE_LENGTH = 80

/** The X article title, else the author and the start of the root post's text. */
function threadTitle(root: XPost): string {
  if (root.title) {
    return root.title
  }

  const name = root.author.name || '@' + root.author.handle
  const text = root.blocks
    .find((block) => block.type !== 'media' && block.text.trim())
    ?.text.replace(/\s+/g, ' ')
    .trim()

  if (!text) {
    return name + ' on X'
  }

  const points = Array.from(text)
  const excerpt = points.length > TITLE_LENGTH ? points.slice(0, TITLE_LENGTH).join('').trimEnd() + '…' : text

  return name + ' on X: "' + excerpt + '"'
}

function destinations(posts: XPost[]): { links: string[]; images: string[] } {
  const links = new Set<string>()
  const images = new Set<string>()

  for (const post of posts) {
    const spans = [...post.blocks.flatMap((block) => block.spans ?? []), ...(post.quote?.spans ?? [])]
    const media = [
      ...post.media,
      ...post.blocks.flatMap((block) => (block.media ? [block.media] : [])),
      ...(post.quote?.media ?? []),
    ]

    for (const span of spans) {
      if (span.url) {
        links.add(span.url)
      }
    }

    if (post.quote?.url) {
      links.add(post.quote.url)
    }

    for (const item of media) {
      if (item.type === 'image') {
        images.add(item.url)
      } else {
        links.add(item.url)

        if (item.posterUrl) {
          images.add(item.posterUrl)
        }
      }
    }
  }

  return { links: [...links], images: [...images] }
}

async function addTranscripts(session: Session, posts: XPost[], playlists: Map<XMedia, string>): Promise<void> {
  for (const post of posts) {
    for (const media of [...post.media, ...(post.quote?.media ?? [])]) {
      const url = playlists.get(media)

      if (!url) {
        continue
      }

      try {
        // eslint-disable-next-line no-await-in-loop -- Read one video at a time to bound caption requests.
        const transcript = await readVideoTranscript(session, url)

        if (transcript) {
          media.transcript = transcript
        }
      } catch {
        session.signal.throwIfAborted()

        if (!post.warnings.includes('transcriptUnavailable')) {
          post.warnings.push('transcriptUnavailable')
        }
      }
    }
  }
}

/**
 * Extracts a public X post, article, or same-author thread as Markdown.
 *
 * @throws {XError} With a code from `X_ERROR_CODES`: `invalidUrl` before any request, `unavailable` for a deleted
 * or protected post, `unsupportedContent` for a root post without renderable content, or a shared transport code.
 */
export async function extractX(url: string, options: ExtractXOptions = {}): Promise<XExtraction> {
  const reference = matchXUrl(url)

  if (!reference) {
    throw new XError('invalidUrl', 'Provide a public X or Twitter post or article URL.')
  }

  const route = options.mode === 'post' ? 'status' : 'thread'
  const target = {
    id: reference.id,
    handle: reference.handle,
    canonicalUrl: 'https://x.com/' + (reference.handle ?? 'i') + '/status/' + reference.id,
  }

  return runExtraction(FXEMBED, options, async (session) => {
    const { text } = await session.read('https://api.fxtwitter.com/2/' + route + '/' + reference.id, POST)
    const body = asRecord(parseJson(text, FXEMBED_JSON))
    const code = typeof body?.code === 'number' ? body.code : undefined

    if (code !== undefined && UNAVAILABLE.has(code)) {
      throw new XError('unavailable', 'The public post is unavailable.', { status: code })
    }

    if (code === 429) {
      throw new XError('rateLimited', 'FxEmbed is temporarily rate limited.', { status: code })
    }

    const status = asRecord(body?.status)

    if (!body || code !== 200 || !status || status.id !== reference.id) {
      throw new XError('invalidDocument', 'FxEmbed returned an incompatible post.')
    }

    const playlists = options.transcripts === false ? undefined : new Map<XMedia, string>()
    const root = normalizeStatus(status, target, playlists)
    const posts: [XPost, ...XPost[]] = [root]
    const skippedPostIds: string[] = []
    const thread =
      route === 'status'
        ? 'notRequested'
        : Array.isArray(body.thread) && typeof asRecord(status.author)?.id === 'string'
          ? 'returned'
          : 'unavailable'

    if (thread === 'returned') {
      for (const reply of selfReplies(status, body.thread)) {
        try {
          posts.push(
            normalizeStatus(
              reply.status,
              { id: reply.id, canonicalUrl: 'https://x.com/i/status/' + reply.id },
              playlists,
            ),
          )
        } catch (error) {
          // A reply with nothing to render must not cost the caller the rest of the thread.
          if (!(error instanceof XError) || error.code !== 'unsupportedContent') {
            throw error
          }

          skippedPostIds.push(reply.id)
        }
      }
    }

    if (playlists?.size) {
      await addTranscripts(session, posts, playlists)
    }

    return {
      source: 'x',
      canonicalUrl: root.canonicalUrl,
      citationUrl: root.canonicalUrl,
      title: threadTitle(root),
      markdown: posts.map(serializeXContent).join('\n---\n\n'),
      ...destinations(posts),
      posts,
      thread,
      skippedPostIds,
    }
  })
}
