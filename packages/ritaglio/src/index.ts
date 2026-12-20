import { matchArticleUrl } from './article/url'
import { matchArxivUrl } from './arxiv/url'
import { ERROR_CODES, RitaglioError } from './errors'
import { matchGitHubUrl, matchGitHubWorkItemUrl } from './github/url'
import { isHackerNewsItemUrl, matchHackerNewsUrl } from './hackernews/url'
import { matchHuggingFaceUrl } from './huggingface/url'
import { matchJobUrl } from './job/url'
import { matchRedditUrl } from './reddit/url'
import { matchXUrl } from './x/url'
import { matchYouTubeUrl } from './youtube/url'

import type { ArticleExtraction, ArticleSettings } from './article/index'
import type { ArxivExtraction, ArxivSettings } from './arxiv/index'
import type { ErrorCodeTable } from './errors'
import type { GitHubExtraction, GitHubSettings, GitHubWorkItemExtraction } from './github/index'
import type { HackerNewsExtraction, HackerNewsSettings } from './hackernews/index'
import type { HuggingFaceExtraction, HuggingFaceSettings } from './huggingface/index'
import type { JobExtraction } from './job/index'
import type { CommonOptions, SourceId } from './internal/options'
import type { UrlReference, UrlReferenceOf } from './internal/reference'
import type { RedditExtraction, RedditSettings } from './reddit/index'
import type { XExtraction, XSettings } from './x/index'
import type { YouTubeExtraction, YouTubeSettings } from './youtube/index'

export type { ExtractionEnvelope } from './internal/extraction'
export type { CommonOptions, CredentialEnv, Fetch, SourceId } from './internal/options'
export type { UrlReference, UrlReferenceOf } from './internal/reference'

/** Any result `extract` can return. `source` discriminates it. */
export type Extraction =
  | ArticleExtraction
  | ArxivExtraction
  | GitHubExtraction
  | GitHubWorkItemExtraction
  | HackerNewsExtraction
  | HuggingFaceExtraction
  | JobExtraction
  | RedditExtraction
  | XExtraction
  | YouTubeExtraction

/** The result of one source. */
export type ExtractionOf<S extends SourceId> = Extract<Extraction, { source: S }>

export interface ClassifyOptions<S extends SourceId = SourceId> {
  /** Allow-list. Omitted means every source. An empty list or an unknown entry throws `RouterError('invalidOptions')`. */
  readonly sources?: readonly S[] | undefined
}

/**
 * Options for {@link extract}: the common options, the `sources` allow-list, and per-source settings keyed by source
 * name.
 */
export interface ExtractOptions<S extends SourceId = SourceId> extends CommonOptions, ClassifyOptions<S> {
  readonly article?: ArticleSettings | undefined
  readonly arxiv?: ArxivSettings | undefined
  readonly github?: GitHubSettings | undefined
  readonly x?: XSettings | undefined
  readonly reddit?: RedditSettings | undefined
  readonly hackernews?: HackerNewsSettings | undefined
  readonly huggingface?: HuggingFaceSettings | undefined
  readonly youtube?: YouTubeSettings | undefined
}

/** Every code a `RouterError` can carry: `invalidUrl` and `invalidOptions`. */
export const ROUTER_ERROR_CODES: ErrorCodeTable['ritaglio'] = ERROR_CODES.ritaglio

export type RouterErrorCode = (typeof ROUTER_ERROR_CODES)[number]

/** Thrown by `classify` and `extract` before any source runs. */
export class RouterError extends RitaglioError<'ritaglio'> {
  readonly moduleName = 'ritaglio'
  override name = 'RouterError'
}

const matchers: { [S in SourceId]: (url: string) => UrlReferenceOf<S> | undefined } = {
  article: matchArticleUrl,
  arxiv: matchArxivUrl,
  github: matchGitHubUrl,
  hackernews: matchHackerNewsUrl,
  huggingface: matchHuggingFaceUrl,
  job: matchJobUrl,
  reddit: matchRedditUrl,
  x: matchXUrl,
  youtube: matchYouTubeUrl,
}

/** URL rules that claim a URL with no usable id, so it fails instead of falling back to the article reader. */
const claims: { readonly [S in SourceId]?: (url: string) => boolean } = {
  hackernews: isHackerNewsItemUrl,
}

/** Dedicated sources first. Article accepts any other http(s) URL. */
const ROUTE_ORDER: readonly SourceId[] = [
  'x',
  'reddit',
  'hackernews',
  'youtube',
  'arxiv',
  'github',
  'huggingface',
  'job',
  'article',
]

function isSourceId(value: unknown): value is SourceId {
  return typeof value === 'string' && Object.hasOwn(matchers, value)
}

function allowed(sources: readonly unknown[] | undefined): ReadonlySet<SourceId> {
  if (sources === undefined) {
    return new Set(ROUTE_ORDER)
  }

  if (!Array.isArray(sources) || sources.length === 0 || !sources.every(isSourceId)) {
    throw new RouterError('invalidOptions', 'Expected sources to list at least one of: ' + ROUTE_ORDER.join(', ') + '.')
  }

  return new Set(sources)
}

/**
 * Says which source would extract `url`, without any request. The first dedicated source whose URL rule accepts it
 * wins; any other http(s) URL is an article. `undefined` when no allowed source accepts the URL.
 *
 * @throws {RouterError} `invalidOptions` for an empty or unknown `sources` entry.
 */
export function classify<const S extends SourceId>(
  url: string,
  options: ClassifyOptions<S> & { readonly sources: readonly S[] },
): UrlReferenceOf<S> | undefined
export function classify(url: string, options?: ClassifyOptions): UrlReference | undefined

export function classify(url: string, options: ClassifyOptions = {}): UrlReference | undefined {
  const sources = allowed(options.sources)

  for (const source of ROUTE_ORDER) {
    const reference = sources.has(source) ? matchers[source](url) : undefined

    if (reference) {
      return reference
    }

    if (sources.has(source) && claims[source]?.(url)) {
      return undefined
    }
  }

  return undefined
}

function common(options: ExtractOptions): CommonOptions {
  const { fetch, signal, timeoutMs, env } = options

  return { fetch, signal, timeoutMs, env }
}

const run: { [S in SourceId]: (url: string, options: ExtractOptions) => Promise<ExtractionOf<S>> } = {
  article: async (url, options) =>
    (await import('./article/index')).extractArticle(url, { ...common(options), ...options.article }),
  arxiv: async (url, options) =>
    (await import('./arxiv/index')).extractArxiv(url, { ...common(options), ...options.arxiv }),
  github: async (url, options) => {
    const { extractGitHub, extractGitHubWorkItem } = await import('./github/index')
    const extractGitHubDocument = matchGitHubWorkItemUrl(url) ? extractGitHubWorkItem : extractGitHub

    return extractGitHubDocument(url, { ...common(options), ...options.github })
  },
  hackernews: async (url, options) =>
    (await import('./hackernews/index')).extractHackerNews(url, { ...common(options), ...options.hackernews }),
  huggingface: async (url, options) =>
    (await import('./huggingface/index')).extractHuggingFace(url, { ...common(options), ...options.huggingface }),
  job: async (url, options) => (await import('./job/index')).extractJob(url, common(options)),
  reddit: async (url, options) =>
    (await import('./reddit/index')).extractReddit(url, { ...common(options), ...options.reddit }),
  x: async (url, options) => (await import('./x/index')).extractX(url, { ...common(options), ...options.x }),
  youtube: async (url, options) =>
    (await import('./youtube/index')).extractYouTube(url, { ...common(options), ...options.youtube }),
}

/**
 * Routes `url` with {@link classify}, imports only that source's module, and runs its extract function.
 *
 * @throws {RouterError} `invalidUrl` when no allowed source accepts the URL, `invalidOptions` for a bad
 * `sources` list.
 * @throws The routed source's error otherwise.
 */
export function extract<const S extends SourceId>(
  url: string,
  options: ExtractOptions<S> & { readonly sources: readonly S[] },
): Promise<ExtractionOf<S>>
export function extract(url: string, options?: ExtractOptions): Promise<Extraction>

export async function extract(url: string, options: ExtractOptions = {}): Promise<Extraction> {
  const reference = classify(url, options)

  if (!reference) {
    throw new RouterError('invalidUrl', 'No allowed source accepts this URL. Expected an absolute http(s) URL.')
  }

  return run[reference.source](url, options)
}
