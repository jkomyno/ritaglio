import type { CommonOptions, Fetch } from '../internal/options'

/**
 * Metadata about one resource a provider found. Only metadata: the traversal never retains a document. `aliases` are
 * other URLs that identify the same resource, and the traversal reconciles them into one node.
 */
export interface DiscoveryCandidate {
  readonly url: string
  readonly aliases?: readonly string[] | undefined
  readonly title?: string | undefined
  /** ISO 8601 publication date, as the provider reports it. */
  readonly publishedAt?: string | undefined
  readonly venue?: { readonly id: string; readonly name?: string | undefined } | undefined
  /** Plain-text abstract, when the provider returns one within its size budget. */
  readonly abstract?: string | undefined
}

/**
 * One candidate a provider page reports. `relation` is `link`, `search`, `references`, or `cited-by` for the built-in
 * providers; a custom provider may use its own. `evidence` is the exact search query, or the citation URL of the
 * extraction that linked the candidate.
 */
export interface DiscoveryMatch {
  readonly candidate: DiscoveryCandidate
  readonly relation: string
  readonly evidence?: string | undefined
}

/**
 * One provider response. `source` is identity metadata learned for an expanded parent, so the traversal can reconcile
 * aliases. A provider must respect `context.limit`; `truncated` says the provider had more to report.
 */
export interface DiscoveryPage {
  readonly matches: readonly DiscoveryMatch[]
  readonly source?: DiscoveryCandidate | undefined
  readonly truncated?: boolean | undefined
}

/** What a provider may use: the run's cancellation signal, a budgeted fetch, and the per-call candidate cap. */
export interface DiscoveryContext {
  /** Aborts with the caller's reason, or with the run's deadline reason. */
  readonly signal: AbortSignal
  /** Counts against the run's request budget and shares its concurrency limit, including every redirect hop. */
  readonly fetch: Fetch
  readonly limit: number
}

/**
 * A source of discovery candidates. `search` contributes depth-0 results for the provider's own query terms; `expand`
 * reports what one candidate links to or cites.
 */
export interface DiscoveryProvider {
  readonly name: string
  readonly search?: ((context: DiscoveryContext) => Promise<DiscoveryPage>) | undefined
  readonly expand?: ((candidate: DiscoveryCandidate, context: DiscoveryContext) => Promise<DiscoveryPage>) | undefined
}

/** How one candidate entered the traversal. `parent` is a {@link DiscoveryNode} id, omitted for roots. */
export interface DiscoveryProvenance {
  readonly parent?: string | undefined
  readonly provider?: string | undefined
  readonly relation: string
  readonly evidence?: string | undefined
  readonly depth: number
}

/** The caller's policy decision for one candidate. `keep` selects it for output; `expand` queues its neighbors. */
export interface DiscoveryDecision {
  readonly keep: boolean
  readonly expand: boolean
}

export interface DiscoveryOptions extends Pick<CommonOptions, 'fetch' | 'signal' | 'timeoutMs'> {
  /** Roots at depth 0. A string seed is used as-is; a candidate contributes its aliases too. */
  readonly seeds?: readonly (string | DiscoveryCandidate)[] | undefined
  readonly providers: readonly DiscoveryProvider[]
  /**
   * Runs before any network request for each new candidate. The default keeps and expands every candidate. A seed or
   * match skipped with `{ keep: false, expand: false }` never appears in the result.
   */
  readonly decide?: ((candidate: DiscoveryCandidate, provenance: DiscoveryProvenance) => DiscoveryDecision) | undefined
  /**
   * How many hops from a root to expand. Default 1. Seeds and search results are depth 0, so 0 runs the providers'
   * searches and reports their matches without expanding any node.
   */
  readonly maxDepth?: number | undefined
  /** Most nodes the result may contain, including unkept bridges. Default 100. */
  readonly maxNodes?: number | undefined
  /** Most edges the result may contain. Default 400. */
  readonly maxEdges?: number | undefined
  /**
   * Most HTTP attempts the run may make through a provider's `context.fetch`, including redirect hops. Default 100. A
   * provider that answers in memory still runs with 0.
   */
  readonly maxRequests?: number | undefined
  /** Most matches read from one provider page. Default 25. */
  readonly perExpansion?: number | undefined
  /** Provider calls in flight at once, and HTTP attempts in flight at once. Default 4. Allowed 1 to 4. */
  readonly concurrency?: number | undefined
}

/** One resource in the result. `id` is the canonical identity; `url` is its canonical URL. */
export interface DiscoveryNode extends DiscoveryCandidate {
  readonly id: string
  /** Minimal hops from any root. */
  readonly depth: number
  /** False for an unkept bridge the traversal had to expand to reach a kept node. */
  readonly kept: boolean
}

export interface DiscoveryEdge extends DiscoveryProvenance {
  /** The target node's id. */
  readonly target: string
}

/** A provider failure the run survived. Ordinary failures do not fail unrelated roots. */
export interface DiscoveryIssue {
  readonly provider: string
  /** The parent node id, when expansion failed. */
  readonly parent?: string | undefined
  readonly message: string
}

/**
 * The bounded result. `truncated` holds run-scope codes: `nodes`, `edges`, `requests`, or `<provider>:page` when a
 * provider page was cut to the per-page cap or reported itself truncated.
 */
export interface DiscoveryResult {
  readonly nodes: readonly DiscoveryNode[]
  readonly edges: readonly DiscoveryEdge[]
  readonly issues: readonly DiscoveryIssue[]
  readonly truncated: readonly string[]
  /** HTTP attempts made through provider fetches, including redirect hops. */
  readonly requests: number
}
