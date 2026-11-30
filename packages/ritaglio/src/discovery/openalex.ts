import { matchArxivUrl } from '../arxiv/url'
import { ERROR_CODES, RitaglioError } from '../errors'
import { parseJson } from '../internal/json'
import { asRecord } from '../internal/record'
import { runExtraction, type ReadRequest, type Session, type Source } from '../internal/request'
import { webUrl } from '../internal/url'

import type { CommonOptions } from '../internal/options'
import type { DiscoveryCandidate, DiscoveryContext, DiscoveryMatch, DiscoveryPage, DiscoveryProvider } from './types'

/** Every code an `OpenAlexError` can carry. This provider adds none to the shared `EXTRACTION_ERROR_CODES`. */
export const OPENALEX_ERROR_CODES: (typeof ERROR_CODES)['ritaglio/discovery'] = ERROR_CODES['ritaglio/discovery']

export type OpenAlexErrorCode = (typeof OPENALEX_ERROR_CODES)[number]

/** Thrown by `openAlexProvider` when its options are invalid, or when OpenAlex returns an unusable payload. */
export class OpenAlexError extends RitaglioError<'ritaglio/discovery'> {
  readonly moduleName = 'ritaglio/discovery'
  override name = 'OpenAlexError'
}

export interface OpenAlexOptions {
  /** Terms or quoted phrases. Each entry is one full-text query with its own share of the caller's limit. */
  readonly query?: readonly string[] | undefined
  /** Earliest publication date, as `YYYY-MM-DD`. Applies to search results and to incoming citations. */
  readonly from?: string | undefined
  /** Latest publication date, as `YYYY-MM-DD`. Applies to search results and to incoming citations. */
  readonly to?: string | undefined
  /** An OpenAlex source ID such as `S4363606243`, or `NeurIPS` / `NIPS` for the NeurIPS proceedings. */
  readonly venue?: string | undefined
  /**
   * Topic and incoming citation order. `relevance` uses OpenAlex's default; `newest` sorts by publication date;
   * `balanced` splits the result allowance between
   * a newest-first page and a default-order page, giving any odd slot to the newest page.
   */
  readonly sort?: 'relevance' | 'newest' | 'balanced' | undefined
  /** Citation directions to walk. Defaults to both. References keep their outbound works outside the date window. */
  readonly directions?: readonly ('references' | 'cited-by')[] | undefined
  /** An OpenAlex API key, sent as `Authorization: Bearer` and never echoed in a message or URL. */
  readonly apiKey?: string | undefined
}

type Direction = 'references' | 'cited-by'
type Sort = 'relevance' | 'newest'

interface Settings {
  readonly query: readonly string[]
  readonly from: string | undefined
  readonly to: string | undefined
  readonly venue: string | undefined
  readonly sort: Sort | 'balanced'
  readonly directions: readonly Direction[]
  readonly apiKey: string | undefined
}

interface Page {
  readonly matches: readonly DiscoveryMatch[]
  readonly truncated: boolean
}

interface ResolvedWork {
  readonly candidate: DiscoveryCandidate
  readonly id: string
}

const BASE = 'https://api.openalex.org'
const MAX_BYTES = 8 * 1024 * 1024
const MAX_PER_PAGE = 100
const MAX_ABSTRACT_WORDS = 2_000
const MAX_ABSTRACT_CHARS = 4_000
const MAX_EVIDENCE_CHARS = 500
const WORK_FIELDS = 'id,doi,display_name,publication_date,primary_location,locations,abstract_inverted_index'
const ABSTRACT_MAPS: ReadonlySet<string> = new Set(['abstractInvertedIndex'])
const NEURIPS_VENUE = 'S4363606243'
const VENUE_ALIASES: ReadonlyMap<string, string> = new Map([
  ['neurips', NEURIPS_VENUE],
  ['nips', NEURIPS_VENUE],
])
const DIRECTIONS: readonly Direction[] = ['references', 'cited-by']
const DOI = /^10\.\d{4,9}\/\S+$/
const ARXIV_DOI = /^10\.48550\/arxiv\.(.+)$/i
const WORK_ID = /^(?:https?:\/\/(?:api\.)?openalex\.org\/(?:works\/)?)?(W\d+)$/i
const SOURCE_ID = /^(?:https?:\/\/openalex\.org\/)?(S\d+)$/i
const DATE = /^\d{4}-\d{2}-\d{2}$/

const OPENALEX: Source = { name: 'OpenAlex', error: OpenAlexError }

const JSON_REQUEST: ReadRequest = {
  accept: 'application/json',
  contentTypes: ['application/json'],
  maxBytes: MAX_BYTES,
}

/**
 * Searches OpenAlex works and walks their citations. Search runs independently of the seeds, so a fresh preprint that
 * cites none of them can still arrive. The caller applies its policy; this provider only returns metadata.
 *
 * @throws {OpenAlexError} `invalidOptions` from the factory before any request.
 */
export function openAlexProvider(options: OpenAlexOptions = {}): DiscoveryProvider {
  const settings = normalize(options)

  return {
    name: 'openalex',
    search: async (context) => search(settings, context),
    expand: async (candidate, context) => expand(settings, candidate, context),
  }
}

function normalize(options: OpenAlexOptions): Settings {
  const query = options.query ?? []

  if (!Array.isArray(query)) {
    throw new OpenAlexError('invalidOptions', 'Expected query to be an array of search terms.')
  }

  const queries: string[] = []

  for (const entry of query) {
    if (typeof entry !== 'string' || !entry.trim()) {
      throw new OpenAlexError('invalidOptions', 'Expected every query entry to be a non-empty search term.')
    }

    const term = entry.trim()

    if (!queries.includes(term)) {
      queries.push(term)
    }
  }

  const from = date(options.from, 'from')
  const to = date(options.to, 'to')

  if (from && to && from > to) {
    throw new OpenAlexError('invalidOptions', 'Expected from to be on or before to.')
  }

  const venue = venueId(options.venue)
  const sort = options.sort ?? 'relevance'

  if (sort !== 'relevance' && sort !== 'newest' && sort !== 'balanced') {
    throw new OpenAlexError('invalidOptions', "Expected sort to be 'relevance', 'newest', or 'balanced'.")
  }

  const directions = directionsOf(options.directions)
  const apiKey = key(options.apiKey)

  return { query: queries, from, to, venue, sort, directions, apiKey }
}

function date(value: unknown, name: string): string | undefined {
  if (value === undefined) {
    return undefined
  }

  if (typeof value !== 'string' || !DATE.test(value)) {
    throw new OpenAlexError('invalidOptions', 'Expected ' + name + ' to be an ISO date, as YYYY-MM-DD.')
  }

  const [year, month, day] = value.split('-').map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day))

  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
    throw new OpenAlexError('invalidOptions', 'Expected ' + name + ' to be a real calendar date.')
  }

  return value
}

function venueId(value: unknown): string | undefined {
  if (value === undefined) {
    return undefined
  }

  if (typeof value === 'string') {
    const alias = VENUE_ALIASES.get(value.trim().toLowerCase())

    if (alias) {
      return alias
    }

    const id = SOURCE_ID.exec(value.trim())?.[1]

    if (id) {
      return id.toUpperCase()
    }
  }

  throw new OpenAlexError('invalidOptions', 'Expected venue to be an OpenAlex source ID such as S4363606243.')
}

function directionsOf(value: unknown): readonly Direction[] {
  if (value === undefined) {
    return DIRECTIONS
  }

  if (!Array.isArray(value)) {
    throw new OpenAlexError('invalidOptions', "Expected directions to list 'references', 'cited-by', or both.")
  }

  const directions: Direction[] = []

  for (const entry of value) {
    if (typeof entry !== 'string' || (entry !== 'references' && entry !== 'cited-by')) {
      throw new OpenAlexError('invalidOptions', "Expected every direction to be 'references' or 'cited-by'.")
    }

    if (!directions.includes(entry)) {
      directions.push(entry)
    }
  }

  return directions
}

function key(value: unknown): string | undefined {
  if (value === undefined) {
    return undefined
  }

  if (typeof value !== 'string' || /\s/.test(value.trim())) {
    throw new OpenAlexError('invalidOptions', 'Expected apiKey to be a non-empty token without whitespace.')
  }

  return value.trim() || undefined
}

// The traversal owns the one deadline; a provider call must not add a shorter one of its own.
function transport(context: DiscoveryContext): Pick<CommonOptions, 'fetch' | 'signal' | 'timeoutMs'> {
  return { fetch: context.fetch, signal: context.signal, timeoutMs: Infinity }
}

function request(settings: Settings): ReadRequest {
  return settings.apiKey ? { ...JSON_REQUEST, headers: { Authorization: 'Bearer ' + settings.apiKey } } : JSON_REQUEST
}

function shares(limit: number, parts: number): number[] {
  const base = Math.floor(limit / parts)
  const remainder = limit % parts

  return Array.from({ length: parts }, (_, index) => base + (index < remainder ? 1 : 0))
}

async function search(settings: Settings, context: DiscoveryContext): Promise<DiscoveryPage> {
  const sharesByQuery = shares(context.limit, Math.max(settings.query.length, 1))

  if (settings.query.length === 0 || sharesByQuery.every((size) => size === 0)) {
    return { matches: [] }
  }

  return runExtraction(OPENALEX, transport(context), async (session) => {
    const matches: DiscoveryMatch[] = []
    const failures: unknown[] = []

    let succeeded = 0
    let truncated = false

    for (const [index, query] of settings.query.entries()) {
      const size = sharesByQuery[index] ?? 0

      if (size === 0) {
        truncated = true
        continue
      }

      try {
        // eslint-disable-next-line no-await-in-loop -- Result order follows the configured query order.
        const page = await searchPage(session, settings, query, size)

        succeeded++
        matches.push(...page.matches)
        truncated ||= page.truncated
      } catch (error) {
        if (context.signal.aborted) {
          throw context.signal.reason
        }

        failures.push(error)
        truncated = true
      }
    }

    // A query that failed costs its share of the result, but the other queries already paid for theirs.
    if (succeeded === 0 && failures.length > 0) {
      throw failures[0]
    }

    const kept = matches.slice(0, context.limit)

    return {
      matches: kept,
      ...(truncated || matches.length > context.limit ? { truncated: true } : {}),
    }
  })
}

async function searchPage(session: Session, settings: Settings, query: string, size: number): Promise<Page> {
  const params = new URLSearchParams()

  params.set('search', query)

  const filter = filters(settings)

  if (filter) {
    params.set('filter', filter)
  }

  return worksPage(session, settings, params, 'search', query, size)
}

async function worksPage(
  session: Session,
  settings: Settings,
  params: URLSearchParams,
  relation: 'search' | 'cited-by',
  evidence: string | undefined,
  size: number,
): Promise<Page> {
  // The first pass gets the odd slot and survives even if the second would exceed the request budget.
  const orders: readonly Sort[] = settings.sort === 'balanced' ? ['newest', 'relevance'] : [settings.sort]
  const pageSizes = shares(size, orders.length)
  const seen = settings.sort === 'balanced' ? new Set<string>() : undefined
  const matches: DiscoveryMatch[] = []

  let succeeded = false
  let truncated = false
  let firstFailure: unknown

  params.set('select', WORK_FIELDS)

  for (const [index, order] of orders.entries()) {
    const perPage = Math.min(pageSizes[index] ?? 0, MAX_PER_PAGE)

    if (perPage === 0) {
      continue
    }

    params.set('per_page', String(perPage))

    if (order === 'newest') {
      params.set('sort', 'publication_date:desc')
    } else {
      params.delete('sort')
    }

    try {
      // eslint-disable-next-line no-await-in-loop -- The newest page has priority over the default page.
      const body = await readObject(session, settings, BASE + '/works?' + params.toString())
      const results = resultsOf(body)

      for (const value of results.slice(0, perPage)) {
        const work = asRecord(value)
        const id = work ? workId(work.id) : undefined
        const resolved = work && id && !seen?.has(id) ? resolve(work, id, settings.venue) : undefined

        if (resolved) {
          seen?.add(resolved.id)
          matches.push({ candidate: resolved.candidate, relation, ...(evidence ? { evidence } : {}) })
        }
      }

      succeeded = true
      truncated ||= results.length > perPage || count(body.meta) > results.length
    } catch (error) {
      session.signal.throwIfAborted()
      firstFailure ??= error
      truncated = true
    }
  }

  if (!succeeded) {
    throw firstFailure
  }

  return { matches, truncated }
}

async function expand(
  settings: Settings,
  candidate: DiscoveryCandidate,
  context: DiscoveryContext,
): Promise<DiscoveryPage> {
  const lookup = lookupFor(candidate)

  if (!lookup) {
    return { matches: [] }
  }

  return runExtraction(OPENALEX, transport(context), async (session) => {
    const work = await readObject(
      session,
      settings,
      BASE + '/works/' + lookup + '?' + new URLSearchParams({ select: WORK_FIELDS }).toString(),
    )
    const id = workId(work.id)

    if (!id) {
      throw new OpenAlexError('invalidDocument', 'OpenAlex returned a work without a work ID.')
    }

    const resolved = resolve(work, id, settings.venue)
    const sharesByDirection = shares(context.limit, Math.max(settings.directions.length, 1))
    const matches: DiscoveryMatch[] = []
    const failures: unknown[] = []

    let succeeded = 0
    let truncated = false

    for (const [index, direction] of settings.directions.entries()) {
      const size = sharesByDirection[index] ?? 0

      if (size === 0) {
        truncated = true
        continue
      }

      try {
        const page =
          direction === 'references'
            ? // eslint-disable-next-line no-await-in-loop -- Direction order follows the configured direction order.
              await referencesPage(session, settings, id, size)
            : // eslint-disable-next-line no-await-in-loop -- Direction order follows the configured direction order.
              await citedByPage(session, settings, id, size)

        succeeded++
        matches.push(...page.matches)
        truncated ||= page.truncated
      } catch (error) {
        if (context.signal.aborted) {
          throw context.signal.reason
        }

        failures.push(error)
        truncated = true
      }
    }

    // A direction that failed costs its share of the result, but the other direction already paid for its share.
    if (succeeded === 0 && failures.length > 0) {
      throw failures[0]
    }

    const kept = matches.slice(0, context.limit)

    return {
      matches: kept,
      ...(resolved ? { source: resolved.candidate } : {}),
      ...(truncated || matches.length > context.limit ? { truncated: true } : {}),
    }
  })
}

async function citedByPage(session: Session, settings: Settings, id: string, size: number): Promise<Page> {
  const params = new URLSearchParams()
  const filter = ['cites:' + id, filters(settings)].filter(Boolean).join(',')

  params.set('filter', filter)

  return worksPage(session, settings, params, 'cited-by', undefined, size)
}

// A bibliography predates the caller's window, so references keep the older works the date and venue filters would drop.
async function referencesPage(session: Session, settings: Settings, id: string, size: number): Promise<Page> {
  const params = new URLSearchParams()
  const perPage = Math.min(size, MAX_PER_PAGE)

  params.set('per_page', String(perPage))

  const body = await readObject(session, settings, BASE + '/works/' + id + '/references?' + params.toString())

  if (!Array.isArray(body.references)) {
    throw new OpenAlexError('invalidDocument', 'OpenAlex returned references without a references list.')
  }

  const matches: DiscoveryMatch[] = []

  let unresolved = 0

  for (const item of body.references.slice(0, perPage)) {
    const reference = asRecord(item)
    const match = reference ? referenceMatch(reference) : undefined

    if (match) {
      matches.push(match)
    } else {
      unresolved++
    }
  }

  // An unmatched bibliography line has no URL we can report, so the page marks the loss instead of inventing a node.
  return {
    matches,
    truncated: unresolved > 0 || body.references.length > perPage || count(body.meta) > body.references.length,
  }
}

function filters(settings: Settings): string | undefined {
  const parts: string[] = []

  if (settings.from) {
    parts.push('from_publication_date:' + settings.from)
  }

  if (settings.to) {
    parts.push('to_publication_date:' + settings.to)
  }

  if (settings.venue) {
    parts.push('locations.source.id:' + settings.venue)
  }

  return parts.length > 0 ? parts.join(',') : undefined
}

async function readObject(session: Session, settings: Settings, url: string): Promise<Record<string, unknown>> {
  const document = await session.read(url, request(settings))
  const payload = asRecord(parseJson(document.text, { maps: ABSTRACT_MAPS }))

  if (!payload) {
    throw new OpenAlexError('invalidDocument', 'OpenAlex returned a response that is not a JSON object.')
  }

  return payload
}

function referenceMatch(reference: Record<string, unknown>): DiscoveryMatch | undefined {
  const doi = doiValue(text(reference.rawDoi))
  const id = workId(reference.workId)
  const arxiv = doi ? arxivFromDoi(doi.doi) : undefined
  const workUrl = id ? 'https://openalex.org/' + id : undefined
  const aliases = [doi?.url, workUrl].filter((url): url is string => Boolean(url))

  if (!arxiv && !doi && !workUrl) {
    return undefined
  }

  const url = arxiv ?? doi?.url ?? workUrl

  if (!url) {
    return undefined
  }

  const evidence = evidenceLine(text(reference.rawReferenceString)) ?? doi?.url

  return {
    candidate: {
      url,
      ...(aliases.filter((alias) => alias !== url).length > 0
        ? { aliases: aliases.filter((alias) => alias !== url) }
        : {}),
    },
    relation: 'references',
    ...(evidence ? { evidence } : {}),
  }
}

function resolve(work: Record<string, unknown>, id: string, venueFilter: string | undefined): ResolvedWork | undefined {
  const doi = workDoi(work)
  const arxiv = arxivFromWork(work, doi?.doi)
  const openalexUrl = 'https://openalex.org/' + id
  const landing = landingPage(work)
  const title = text(work.displayName)
  const url = arxiv ?? doi?.url ?? landing ?? (title ? openalexUrl : undefined)

  if (!url) {
    return undefined
  }

  const aliases = unique([openalexUrl, doi?.url, leadingPdf(work), landing]).filter((alias) => alias !== url)
  const published = publishedAt(work)
  const venue = venueOf(work, venueFilter)
  const summary = abstractOf(work)
  const candidate: DiscoveryCandidate = {
    url,
    ...(aliases.length > 0 ? { aliases } : {}),
    ...(title ? { title } : {}),
    ...(published ? { publishedAt: published } : {}),
    ...(venue ? { venue } : {}),
    ...(summary ? { abstract: summary } : {}),
  }

  return { candidate, id }
}

function workDoi(work: Record<string, unknown>): { doi: string; url: string } | undefined {
  const own = doiValue(text(work.doi))

  if (own) {
    return own
  }

  for (const location of locations(work)) {
    const doi = doiValue(text(location.doi))

    if (doi) {
      return doi
    }
  }

  return undefined
}

function locations(work: Record<string, unknown>): Record<string, unknown>[] {
  const primary = asRecord(work.primaryLocation)
  const all = array(work.locations).flatMap((location) => {
    const record = asRecord(location)

    return record ? [record] : []
  })

  return primary ? [primary, ...all] : all
}

function landingPage(work: Record<string, unknown>): string | undefined {
  for (const location of locations(work)) {
    const landing = webUrl(location.landingPageUrl)

    if (landing) {
      return landing
    }
  }

  return undefined
}

function leadingPdf(work: Record<string, unknown>): string | undefined {
  for (const location of locations(work)) {
    const pdf = webUrl(location.pdfUrl)

    if (pdf) {
      return pdf
    }
  }

  return undefined
}

// A venue filter matches any location, so report that source even when the primary location is a preprint server.
function venueOf(
  work: Record<string, unknown>,
  preferred: string | undefined,
): { id: string; name?: string } | undefined {
  const sources = locations(work).flatMap((location) => {
    const source = asRecord(location.source)
    const id = source ? sourceId(source.id) : undefined

    if (!source || !id) {
      return []
    }

    const name = text(source.displayName)

    return [{ id, ...(name ? { name } : {}) }]
  })

  return sources.find((source) => source.id === preferred) ?? sources[0]
}

function publishedAt(work: Record<string, unknown>): string | undefined {
  const value = text(work.publicationDate)

  return value && DATE.test(value) ? value : undefined
}

function arxivFromWork(work: Record<string, unknown>, doi: string | undefined): string | undefined {
  const fromDoi = doi ? arxivFromDoi(doi) : undefined

  if (fromDoi) {
    return fromDoi
  }

  for (const location of locations(work)) {
    for (const value of [location.landingPageUrl, location.pdfUrl]) {
      const reference = typeof value === 'string' ? matchArxivUrl(value) : undefined

      if (reference) {
        return reference.abstractUrl
      }
    }

    const locationDoi = doiValue(text(location.doi))
    const fromLocation = locationDoi ? arxivFromDoi(locationDoi.doi) : undefined

    if (fromLocation) {
      return fromLocation
    }
  }

  return undefined
}

function arxivFromDoi(doi: string): string | undefined {
  const id = ARXIV_DOI.exec(doi)?.[1]

  return id ? matchArxivUrl('https://arxiv.org/abs/' + id)?.abstractUrl : undefined
}

function doiValue(value: string | undefined): { doi: string; url: string } | undefined {
  const raw = value?.trim()

  if (!raw) {
    return undefined
  }

  let doi = raw

  if (URL.canParse(raw)) {
    const url = new URL(raw)

    if (
      url.protocol !== 'https:' ||
      !/^(?:www\.)?(?:dx\.)?doi\.org$/i.test(url.hostname) ||
      url.username ||
      url.password
    ) {
      return undefined
    }

    try {
      doi = decodeURIComponent(url.pathname.replace(/^\//, ''))
    } catch {
      return undefined
    }
  }

  if (!DOI.test(doi) || doi.includes('?') || doi.includes('#')) {
    return undefined
  }

  return { doi, url: 'https://doi.org/' + doi }
}

function lookupFor(candidate: DiscoveryCandidate): string | undefined {
  return unique([candidate.url, ...(candidate.aliases ?? [])])
    .map(lookupOf)
    .find((lookup): lookup is string => Boolean(lookup))
}

function lookupOf(input: string): string | undefined {
  if (!URL.canParse(input)) {
    return undefined
  }

  const url = new URL(input)
  const id = workId(url.href)

  if (id) {
    return id
  }

  const arxiv = matchArxivUrl(url.href)

  if (arxiv) {
    // OpenAlex keys the DOI without the version, while the candidate keeps the pinned extraction URL.
    return 'doi:10.48550/arxiv.' + arxiv.id
  }

  const doi = doiValue(url.href)

  return doi ? 'doi:' + doi.doi : undefined
}

function workId(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined
  }

  return WORK_ID.exec(value.trim())?.[1]?.toUpperCase()
}

function sourceId(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined
  }

  return SOURCE_ID.exec(value.trim())?.[1]?.toUpperCase()
}

function abstractOf(work: Record<string, unknown>): string | undefined {
  const index = asRecord(work.abstractInvertedIndex)

  if (!index) {
    return undefined
  }

  const slots: [number, string][] = []

  for (const [word, positions] of Object.entries(index)) {
    if (!Array.isArray(positions) || !word || word.length > 64) {
      continue
    }

    for (const position of positions) {
      if (typeof position !== 'number' || !Number.isSafeInteger(position) || position < 0) {
        continue
      }

      slots.push([position, word])

      if (slots.length >= MAX_ABSTRACT_WORDS) {
        break
      }
    }

    if (slots.length >= MAX_ABSTRACT_WORDS) {
      break
    }
  }

  const textValue = slots
    .toSorted(([left], [right]) => left - right)
    .map(([, word]) => word)
    .join(' ')
    .slice(0, MAX_ABSTRACT_CHARS)
    .trim()

  return textValue || undefined
}

function text(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined
  }

  const trimmed = value.replace(/\s+/g, ' ').trim()

  return trimmed || undefined
}

function evidenceLine(value: string | undefined): string | undefined {
  return value ? value.slice(0, MAX_EVIDENCE_CHARS) : undefined
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function resultsOf(body: Record<string, unknown>): unknown[] {
  if (!Array.isArray(body.results)) {
    throw new OpenAlexError('invalidDocument', 'OpenAlex returned works without a results list.')
  }

  return body.results
}

function count(value: unknown): number {
  const meta = asRecord(value)
  const total = meta?.count

  return typeof total === 'number' && Number.isSafeInteger(total) && total >= 0 ? total : 0
}

function unique(values: readonly (string | undefined)[]): string[] {
  const seen = new Set<string>()

  return values.filter((value): value is string => {
    if (!value || seen.has(value)) {
      return false
    }

    seen.add(value)
    return true
  })
}
