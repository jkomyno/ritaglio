import { RitaglioError } from '../errors'
import { classify } from '../index'
import { asRecord } from '../internal/record'
import { DEFAULT_TIMEOUT_MS } from '../internal/request'
import { articleKey, webUrl } from '../internal/url'

import type { Fetch } from '../internal/options'
import type {
  DiscoveryCandidate,
  DiscoveryContext,
  DiscoveryDecision,
  DiscoveryEdge,
  DiscoveryIssue,
  DiscoveryMatch,
  DiscoveryNode,
  DiscoveryOptions,
  DiscoveryPage,
  DiscoveryProvenance,
  DiscoveryProvider,
  DiscoveryResult,
} from './types'

const DEFAULT_MAX_DEPTH = 1
const DEFAULT_MAX_NODES = 100
const DEFAULT_MAX_EDGES = 400
const DEFAULT_MAX_REQUESTS = 100
const DEFAULT_PER_EXPANSION = 25
const DEFAULT_CONCURRENCY = 4
const MAX_CONCURRENCY = 4
const MAX_TIMEOUT_MS = 2_147_483_647
const SEED_RELATION = 'seed'

/** A canonical URL identity: `key` is stable across URL spellings, `aliases` keep spellings worth extracting. */
interface Identity {
  readonly key: string
  readonly canonicalUrl: string
  readonly aliases: readonly string[]
}

interface Metadata {
  title?: string | undefined
  publishedAt?: string | undefined
  venue?: { readonly id: string; readonly name?: string | undefined } | undefined
  abstract?: string | undefined
}

interface Config {
  readonly seeds: readonly DiscoveryCandidate[]
  readonly providers: readonly DiscoveryProvider[]
  readonly decide: (candidate: DiscoveryCandidate, provenance: DiscoveryProvenance) => DiscoveryDecision
  readonly maxDepth: number
  readonly maxNodes: number
  readonly maxEdges: number
  readonly maxRequests: number
  readonly perExpansion: number
  readonly concurrency: number
  readonly fetch: Fetch
  readonly signal: AbortSignal
}

/** One canonical resource. A loser of an alias merge points at its winner through `redirect`. */
interface Entry {
  readonly order: number
  readonly id: string
  readonly url: string
  metadata: Metadata
  readonly keys: Set<string>
  readonly aliases: Set<string>
  depth: number
  kept: boolean
  expand: boolean
  expanded: boolean
  redirect?: Entry | undefined
}

interface Waiter {
  readonly signal: AbortSignal
  readonly resolve: () => void
  readonly reject: (reason: unknown) => void
  readonly onAbort: () => void
  granted: boolean
}

class BudgetError extends Error {
  override name = 'BudgetError'
}

class DiscoveryError extends RitaglioError<'ritaglio/discovery'> {
  readonly moduleName = 'ritaglio/discovery'
  override name = 'DiscoveryError'
}

/** A counter and a queue that keep at most `max` tasks in flight, handing a released slot straight to the next task. */
function limiter(max: number) {
  let active = 0
  const waiting: Waiter[] = []

  return async <T>(signal: AbortSignal, task: () => Promise<T>): Promise<T> => {
    signal.throwIfAborted()

    if (active < max) {
      active++
    } else {
      await new Promise<void>((resolve, reject) => {
        const waiter: Waiter = {
          signal,
          resolve,
          reject,
          granted: false,
          onAbort: () => {
            if (waiter.granted) {
              return
            }

            const index = waiting.indexOf(waiter)

            if (index >= 0) {
              waiting.splice(index, 1)
            }

            reject(signal.reason)
          },
        }

        signal.addEventListener('abort', waiter.onAbort, { once: true })
        waiting.push(waiter)
      })
    }

    try {
      signal.throwIfAborted()
      return await task()
    } finally {
      const next = waiting.shift()

      if (next) {
        next.granted = true
        next.signal.removeEventListener('abort', next.onAbort)
        next.resolve()
      } else {
        active--
      }
    }
  }
}

function bounded(value: number | undefined, fallback: number, name: string, minimum: number, maximum: number): number {
  const resolved = value ?? fallback

  if (!Number.isSafeInteger(resolved) || resolved < minimum || resolved > maximum) {
    throw new DiscoveryError(
      'invalidOptions',
      'Expected ' +
        name +
        ' to be a safe integer from ' +
        minimum +
        ' to ' +
        maximum +
        ', got ' +
        String(resolved) +
        '.',
    )
  }

  return resolved
}

function deadlineTime(value: number | undefined): number {
  const resolved = value ?? DEFAULT_TIMEOUT_MS

  if (resolved !== Infinity && (typeof resolved !== 'number' || !(resolved > 0 && resolved <= MAX_TIMEOUT_MS))) {
    throw new DiscoveryError(
      'invalidOptions',
      'Expected timeoutMs to be positive and at most ' + MAX_TIMEOUT_MS + ', or Infinity.',
    )
  }

  return resolved
}

function seedCandidate(seed: string | DiscoveryCandidate): DiscoveryCandidate {
  const candidate = typeof seed === 'string' ? { url: seed } : seed

  if (!candidate || typeof candidate.url !== 'string' || !webUrl(candidate.url)) {
    throw new DiscoveryError('invalidUrl', 'Expected a seed to be an absolute http(s) URL without credentials.')
  }

  return candidate
}

function configure(options: DiscoveryOptions): Config {
  if (!options || !Array.isArray(options.providers)) {
    throw new DiscoveryError('invalidOptions', 'Expected providers to be an array.')
  }

  if (options.seeds !== undefined && !Array.isArray(options.seeds)) {
    throw new DiscoveryError('invalidOptions', 'Expected seeds to be an array.')
  }

  for (const value of options.providers) {
    const provider = asRecord(value)

    if (!provider || typeof provider.name !== 'string' || !provider.name) {
      throw new DiscoveryError('invalidOptions', 'Expected every provider to have a non-empty name.')
    }

    if (provider.search !== undefined && typeof provider.search !== 'function') {
      throw new DiscoveryError('invalidOptions', 'Expected provider ' + provider.name + '.search to be a function.')
    }

    if (provider.expand !== undefined && typeof provider.expand !== 'function') {
      throw new DiscoveryError('invalidOptions', 'Expected provider ' + provider.name + '.expand to be a function.')
    }
  }

  if (options.decide !== undefined && typeof options.decide !== 'function') {
    throw new DiscoveryError('invalidOptions', 'Expected decide to be a function.')
  }

  const seeds = (options.seeds ?? []).map(seedCandidate)
  const timeoutMs = deadlineTime(options.timeoutMs)
  const timer = timeoutMs === Infinity ? undefined : AbortSignal.timeout(timeoutMs)
  const caller = options.signal
  const signal = caller ? AbortSignal.any(timer ? [caller, timer] : [caller]) : (timer ?? new AbortController().signal)

  return {
    seeds,
    providers: options.providers,
    decide: options.decide ?? (() => ({ keep: true, expand: true })),
    maxDepth: bounded(options.maxDepth, DEFAULT_MAX_DEPTH, 'maxDepth', 0, Number.MAX_SAFE_INTEGER),
    maxNodes: bounded(options.maxNodes, DEFAULT_MAX_NODES, 'maxNodes', 0, Number.MAX_SAFE_INTEGER),
    maxEdges: bounded(options.maxEdges, DEFAULT_MAX_EDGES, 'maxEdges', 0, Number.MAX_SAFE_INTEGER),
    maxRequests: bounded(options.maxRequests, DEFAULT_MAX_REQUESTS, 'maxRequests', 0, Number.MAX_SAFE_INTEGER),
    perExpansion: bounded(options.perExpansion, DEFAULT_PER_EXPANSION, 'perExpansion', 0, Number.MAX_SAFE_INTEGER),
    concurrency: bounded(options.concurrency, DEFAULT_CONCURRENCY, 'concurrency', 1, MAX_CONCURRENCY),
    fetch: options.fetch ?? fetch,
    signal,
  }
}

/**
 * Canonical Ritaglio identity for a URL, or `undefined` when it is not an http(s) URL without credentials. Two URLs
 * with the same key name one resource. Shared with `ritaglio/discovery`'s link provider.
 */
export function identityKey(input: string): string | undefined {
  return identify(input)?.key
}

/**
 * Canonical Ritaglio identity for a URL. arXiv spellings merge by version-free work id, GitHub spellings by repository
 * or selected work item, and DOI links by normalized DOI. A generic key drops the navigation fragment and keeps the
 * query. A malformed DOI escape falls back to the generic identity instead of throwing.
 */
function identify(input: string): Identity | undefined {
  const href = webUrl(input)

  if (!href) {
    return undefined
  }

  const url = new URL(href)
  const reference = classify(href)

  if (reference?.source === 'arxiv') {
    const canonicalUrl = 'https://arxiv.org/abs/' + reference.id

    return {
      key: 'arxiv:' + reference.id,
      canonicalUrl,
      aliases: distinct([href, reference.abstractUrl], canonicalUrl),
    }
  }

  if (reference?.source === 'github') {
    const repository = reference.repository.toLowerCase()
    const canonicalUrl =
      reference.kind === undefined
        ? 'https://github.com/' + repository
        : 'https://github.com/' +
          repository +
          '/' +
          (reference.kind === 'pullRequest' ? 'pull' : 'issues') +
          '/' +
          reference.number +
          (reference.anchor ? '#' + reference.anchor : '')

    return { key: reference.key, canonicalUrl, aliases: distinct([href], canonicalUrl) }
  }

  const host = url.hostname.toLowerCase()

  if (host === 'doi.org' || host === 'www.doi.org' || host === 'dx.doi.org') {
    try {
      const doi = decodeURIComponent(url.pathname.slice(1)).trim().toLowerCase()

      if (/^10\.\d{4,9}\/\S+$/.test(doi)) {
        const canonicalUrl = 'https://doi.org/' + doi

        return { key: 'doi:' + doi, canonicalUrl, aliases: distinct([href], canonicalUrl) }
      }
    } catch {
      // A bad percent escape is not a DOI. The generic identity below still normalizes it safely.
    }
  }

  url.hash = ''

  const bare = url.href
  const key = reference && reference.source !== 'article' ? reference.key : articleKey(bare)

  return { key, canonicalUrl: bare, aliases: distinct([href], bare) }
}

function distinct(values: readonly string[], canonicalUrl: string): string[] {
  return [...new Set(values)].filter((value) => value !== canonicalUrl)
}

function identitiesOf(candidate: DiscoveryCandidate): Identity[] {
  const identities: Identity[] = []
  const seen = new Set<string>()

  for (const url of [candidate.url, ...(candidate.aliases ?? [])]) {
    const identity = identify(url)

    if (identity && !seen.has(identity.key)) {
      seen.add(identity.key)
      identities.push(identity)
    }
  }

  return identities
}

function spellingsOf(candidate: DiscoveryCandidate): string[] {
  const spellings: string[] = []

  for (const value of [candidate.url, ...(candidate.aliases ?? [])]) {
    const href = webUrl(value)

    if (href && !spellings.includes(href)) {
      spellings.push(href)
    }
  }

  return spellings
}

function metadataOf(candidate: DiscoveryCandidate): Metadata {
  return {
    title: candidate.title,
    publishedAt: candidate.publishedAt,
    venue: candidate.venue,
    abstract: candidate.abstract,
  }
}

function fill(entry: Entry, candidate: DiscoveryCandidate): void {
  const metadata = { ...entry.metadata }

  if (metadata.title === undefined && candidate.title !== undefined) {
    metadata.title = candidate.title
  }

  if (metadata.publishedAt === undefined && candidate.publishedAt !== undefined) {
    metadata.publishedAt = candidate.publishedAt
  }

  if (metadata.venue === undefined && candidate.venue !== undefined) {
    metadata.venue = candidate.venue
  }

  if (metadata.abstract === undefined && candidate.abstract !== undefined) {
    metadata.abstract = candidate.abstract
  }

  entry.metadata = metadata
}

function addAlias(entry: Entry, value: string | undefined): void {
  if (value && value !== entry.url) {
    entry.aliases.add(value)
  }
}

function canonicalEntry(entry: Entry): Entry {
  let current = entry

  while (current.redirect) {
    current = current.redirect
  }

  return current
}

function resolveId(state: State, id: string): string {
  const entry = state.records.get(id) ?? state.redirects.get(id)

  return entry ? canonicalEntry(entry).id : id
}

function merge(state: State, left: Entry, right: Entry): Entry {
  const first = canonicalEntry(left)
  const second = canonicalEntry(right)

  if (first === second) {
    return first
  }

  const winner = first.order <= second.order ? first : second
  const loser = winner === first ? second : first

  winner.depth = Math.min(winner.depth, loser.depth)
  winner.kept = winner.kept || loser.kept
  winner.expand = winner.expand || loser.expand
  winner.expanded = winner.expanded || loser.expanded
  fill(winner, { url: loser.url, ...loser.metadata })

  for (const alias of loser.aliases) {
    addAlias(winner, alias)
  }

  for (const key of loser.keys) {
    winner.keys.add(key)
    state.aliasIndex.set(key, winner)
  }

  addAlias(winner, loser.url)
  loser.redirect = winner
  state.redirects.set(loser.id, winner)
  state.records.delete(loser.id)

  return winner
}

function edgeKey(edge: DiscoveryEdge): string {
  return [edge.parent ?? '', edge.provider ?? '', edge.relation, edge.evidence ?? '', edge.target].join('\n')
}

function connect(state: State, target: string, provenance: DiscoveryProvenance): void {
  const edge: DiscoveryEdge = { ...provenance, target }
  const key = edgeKey(edge)

  if (state.edges.has(key)) {
    return
  }

  if (state.edges.size >= state.config.maxEdges) {
    state.truncated.add('edges')
    return
  }

  state.edges.set(key, edge)
}

/** The traversal state. Provider outcomes are applied in one synchronous pass, so alias merges never race. */
interface State {
  readonly records: Map<string, Entry>
  readonly aliasIndex: Map<string, Entry>
  readonly redirects: Map<string, Entry>
  readonly edges: Map<string, DiscoveryEdge>
  readonly issues: DiscoveryIssue[]
  readonly truncated: Set<string>
  readonly config: Config
  readonly runProvider: <T>(task: () => Promise<T>) => Promise<T>
  requests: number
  order: number
}

function admit(state: State, candidate: DiscoveryCandidate, provenance: DiscoveryProvenance): Entry | undefined {
  if (!identify(candidate.url)) {
    return undefined
  }

  const identities = identitiesOf(candidate)
  const spellings = spellingsOf(candidate)
  const decision = state.config.decide(candidate, provenance)

  if (!decision.keep && !decision.expand) {
    return undefined
  }

  const related: Entry[] = []

  for (const identity of identities) {
    const entry = state.aliasIndex.get(identity.key)

    if (entry) {
      const canonical = canonicalEntry(entry)

      if (!related.includes(canonical)) {
        related.push(canonical)
      }
    }
  }

  related.sort((left, right) => left.order - right.order)

  let entry = related[0]

  if (!entry) {
    if (state.records.size >= state.config.maxNodes) {
      state.truncated.add('nodes')
      return undefined
    }

    const own = identities[0]

    entry = {
      order: state.order++,
      id: own.key,
      url: spellings[0] ?? own.canonicalUrl,
      metadata: metadataOf(candidate),
      keys: new Set(),
      aliases: new Set(),
      depth: provenance.depth,
      kept: decision.keep,
      expand: decision.expand,
      expanded: false,
    }
    state.records.set(entry.id, entry)
  } else {
    for (const other of related.slice(1)) {
      entry = merge(state, entry, other)
    }

    entry.depth = Math.min(entry.depth, provenance.depth)
    entry.kept = entry.kept || decision.keep
    entry.expand = entry.expand || decision.expand
    fill(entry, candidate)
  }

  for (const identity of identities) {
    state.aliasIndex.set(identity.key, entry)
    entry.keys.add(identity.key)
    addAlias(entry, identity.canonicalUrl)

    for (const alias of identity.aliases) {
      addAlias(entry, alias)
    }
  }

  for (const spelling of spellings) {
    addAlias(entry, spelling)
  }

  return entry
}

/** Folds identity and metadata a provider learned for an expanded parent back into that parent's canonical entry. */
function reconcileSource(state: State, parent: Entry, source: DiscoveryCandidate | undefined): Entry {
  if (!source) {
    return canonicalEntry(parent)
  }

  const identities = identitiesOf(source)
  const related = [canonicalEntry(parent)]

  for (const identity of identities) {
    const entry = state.aliasIndex.get(identity.key)

    if (entry) {
      const canonical = canonicalEntry(entry)

      if (!related.includes(canonical)) {
        related.push(canonical)
      }
    }
  }

  related.sort((left, right) => left.order - right.order)

  let entry = related[0]

  for (const other of related.slice(1)) {
    entry = merge(state, entry, other)
  }

  fill(entry, source)

  for (const identity of identities) {
    state.aliasIndex.set(identity.key, entry)
    entry.keys.add(identity.key)
    addAlias(entry, identity.canonicalUrl)

    for (const alias of identity.aliases) {
      addAlias(entry, alias)
    }
  }

  for (const spelling of spellingsOf(source)) {
    addAlias(entry, spelling)
  }

  return entry
}

function report(state: State, provider: DiscoveryProvider, page: DiscoveryPage): void {
  if (page.truncated) {
    state.truncated.add(provider.name + ':page')
  }
}

function pageMatches(state: State, provider: DiscoveryProvider, page: DiscoveryPage): readonly DiscoveryMatch[] {
  if (page.matches.length > state.config.perExpansion) {
    state.truncated.add(provider.name + ':page')
  }

  return page.matches.slice(0, state.config.perExpansion)
}

function admitMatches(state: State, provider: DiscoveryProvider, page: DiscoveryPage, parent: Entry | undefined): void {
  for (const match of pageMatches(state, provider, page)) {
    const provenance: DiscoveryProvenance = {
      parent: parent?.id,
      provider: provider.name,
      relation: match.relation,
      evidence: match.evidence,
      depth: parent === undefined ? 0 : parent.depth + 1,
    }
    const entry = admit(state, match.candidate, provenance)

    if (entry) {
      connect(state, entry.id, provenance)
    }
  }
}

interface Outcome {
  readonly provider: DiscoveryProvider
  readonly parent?: Entry | undefined
  readonly page?: DiscoveryPage | undefined
  readonly error?: unknown
}

/** Settles with `work`, or rejects with the signal's reason as soon as it aborts, even if `work` never settles. */
async function untilAborted<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason)

    signal.addEventListener('abort', onAbort, { once: true })

    let promise: Promise<T>

    try {
      promise = work()
    } catch (error) {
      signal.removeEventListener('abort', onAbort)
      reject(error)
      return
    }

    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        return resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        return reject(error)
      },
    )
  })
}

function contextOf(state: State, fetchGuarded: Fetch): DiscoveryContext {
  return { signal: state.config.signal, fetch: fetchGuarded, limit: state.config.perExpansion }
}

function candidateOf(entry: Entry): DiscoveryCandidate {
  return {
    url: entry.url,
    aliases: entry.aliases.size > 0 ? [...entry.aliases] : undefined,
    ...entry.metadata,
  }
}

async function job(
  state: State,
  provider: DiscoveryProvider,
  parent: Entry | undefined,
  work: () => Promise<DiscoveryPage>,
): Promise<Outcome> {
  try {
    const page = await state.runProvider(() => untilAborted(work, state.config.signal))

    return { provider, parent, page }
  } catch (error) {
    if (state.config.signal.aborted) {
      throw state.config.signal.reason
    }

    return { provider, parent, error }
  }
}

function applyOutcome(state: State, outcome: Outcome): void {
  const parent = outcome.parent ? canonicalEntry(outcome.parent) : undefined

  if ('error' in outcome) {
    state.issues.push({
      provider: outcome.provider.name,
      parent: parent?.id,
      message:
        outcome.error instanceof Error
          ? outcome.error.message
          : typeof outcome.error === 'string'
            ? outcome.error
            : 'The provider rejected without an error message.',
    })
    return
  }

  const page = outcome.page

  if (!page) {
    return
  }

  report(state, outcome.provider, page)
  admitMatches(state, outcome.provider, page, parent ? reconcileSource(state, parent, page.source) : parent)
}

function nodeOf(entry: Entry): DiscoveryNode {
  return {
    url: entry.url,
    aliases: entry.aliases.size > 0 ? [...entry.aliases] : undefined,
    ...entry.metadata,
    id: entry.id,
    depth: entry.depth,
    kept: entry.kept,
  }
}

/**
 * Walks discovery providers in stable breadth-first layers from seeds and depth-0 search results, under node, edge,
 * request, per-page and concurrency budgets.
 *
 * `maxRequests` counts actual `context.fetch` calls, so `0` still lets a custom provider answer offline. A caller
 * abort or an elapsed `timeoutMs` rejects with the abort reason; other provider failures are reported in `issues` and
 * do not stop unrelated roots.
 */
export async function discover(options: DiscoveryOptions): Promise<DiscoveryResult> {
  const config = configure(options)

  config.signal.throwIfAborted()

  const network = limiter(config.concurrency)
  const providerJobs = limiter(config.concurrency)
  const state: State = {
    records: new Map(),
    aliasIndex: new Map(),
    redirects: new Map(),
    edges: new Map(),
    issues: [],
    truncated: new Set(),
    config,
    runProvider: (task) => providerJobs(config.signal, task),
    requests: 0,
    order: 0,
  }
  const budgetError = new BudgetError('The discovery request budget is exhausted.')
  const budget = new AbortController()
  const deny = (): never => {
    state.truncated.add('requests')
    budget.abort(budgetError)
    throw budgetError
  }
  const guardedFetch: Fetch = async (url, init) => {
    const signal = init?.signal ? AbortSignal.any([init.signal, config.signal]) : config.signal

    signal.throwIfAborted()

    if (state.requests >= config.maxRequests) {
      deny()
    }

    try {
      return await network(AbortSignal.any([signal, budget.signal]), async () => {
        signal.throwIfAborted()

        if (state.requests >= config.maxRequests) {
          deny()
        }

        state.requests++

        if (state.requests >= config.maxRequests) {
          budget.abort(budgetError)
        }

        let response: Response

        try {
          response = await config.fetch(url, { ...init, signal })
        } catch (error) {
          if (signal.aborted) {
            throw signal.reason
          }

          throw error
        }

        if (signal.aborted) {
          await response.body?.cancel().catch(() => {})
          throw signal.reason
        }

        return response
      })
    } catch (error) {
      if (error === budgetError) {
        state.truncated.add('requests')
      }

      throw error
    }
  }

  for (const seed of config.seeds) {
    const provenance: DiscoveryProvenance = { relation: SEED_RELATION, depth: 0 }
    const entry = admit(state, seed, provenance)

    if (entry) {
      connect(state, entry.id, provenance)
    }
  }

  const context = contextOf(state, guardedFetch)
  const searches: Promise<Outcome>[] = []

  for (const provider of config.providers) {
    const search = provider.search?.bind(provider)

    if (search) {
      searches.push(job(state, provider, undefined, () => search(context)))
    }
  }

  if (searches.length > 0) {
    const outcomes = await Promise.all(searches)

    config.signal.throwIfAborted()

    for (const outcome of outcomes) {
      applyOutcome(state, outcome)
    }
  }

  for (let level = 0; level < config.maxDepth; level++) {
    config.signal.throwIfAborted()

    const queue = [...state.records.values()]
      .filter((entry) => entry.depth <= level && entry.expand && !entry.expanded)
      .toSorted((left, right) => left.order - right.order)

    for (const entry of queue) {
      entry.expanded = true
    }

    const jobs: Promise<Outcome>[] = []

    for (const entry of queue) {
      for (const provider of config.providers) {
        const expand = provider.expand?.bind(provider)

        if (expand) {
          jobs.push(job(state, provider, entry, () => expand(candidateOf(entry), context)))
        }
      }
    }

    if (jobs.length === 0) {
      break
    }

    // eslint-disable-next-line no-await-in-loop -- Each layer discovers the next layer's candidates.
    const outcomes = await Promise.all(jobs)

    config.signal.throwIfAborted()

    for (const outcome of outcomes) {
      applyOutcome(state, outcome)
    }
  }

  config.signal.throwIfAborted()

  const edges: DiscoveryEdge[] = []
  const seenEdges = new Set<string>()

  for (const edge of state.edges.values()) {
    const resolved: DiscoveryEdge = {
      ...edge,
      parent: edge.parent === undefined ? undefined : resolveId(state, edge.parent),
      target: resolveId(state, edge.target),
    }
    const key = edgeKey(resolved)

    if (!seenEdges.has(key)) {
      seenEdges.add(key)
      edges.push(resolved)
    }
  }

  return {
    nodes: [...state.records.values()].toSorted((left, right) => left.order - right.order).map(nodeOf),
    edges,
    issues: state.issues.map((issue) => ({
      ...issue,
      parent: issue.parent === undefined ? undefined : resolveId(state, issue.parent),
    })),
    truncated: [...state.truncated],
    requests: state.requests,
  }
}
