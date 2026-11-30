import { RitaglioError } from '../errors'
import { identityKey } from './walk'

import type { DiscoveryEdge, DiscoveryNode, DiscoveryResult } from './types'

/** The terms and cap a {@link rankLiterature} call uses. `limit` defaults to no slice, and `0` returns no entries. */
export interface LiteratureRankOptions {
  /** Terms or phrases to score against titles and abstracts. Matching is case- and Unicode-normalized. */
  readonly terms?: readonly string[]
  /** Most ranked entries to return. Defaults to no slice; `0` is allowed. */
  readonly limit?: number
}

/** One candidate the ranking kept, with the evidence behind its score. */
export interface RankedLiterature {
  readonly node: DiscoveryNode
  readonly score: number
  /** The supplied terms this node matched, in the order the caller gave them. */
  readonly matchedTerms: readonly string[]
  /** Seeds that reach this node over citation edges, with the observed hop distance. */
  readonly citationSeeds: readonly { readonly id: string; readonly depth: number }[]
  /** Distinct search evidence strings that reported this node. */
  readonly searchQueries: readonly string[]
}

/** One paper cited by or citing the focal paper, with every edge that supplied the evidence. */
export interface LiteratureNeighbor {
  readonly node: DiscoveryNode
  /** `references` means the focal paper cites this one; `cited-by` means this one cites the focal paper. */
  readonly relation: 'references' | 'cited-by'
  readonly edges: readonly DiscoveryEdge[]
}

type CitationRelation = LiteratureNeighbor['relation']

const CITATION_RELATIONS: ReadonlySet<string> = new Set<CitationRelation>(['references', 'cited-by'])
const SEED_RELATION = 'seed'
const SEARCH_RELATION = 'search'
const TITLE_SCORE = 4
const ABSTRACT_SCORE = 2
const DIRECT_SEED_SCORE = 3
const FAR_SEED_SCORE = 1
const SEARCH_SCORE = 1
const TOKEN = /[\p{L}\p{N}]+/gu

class LiteratureError extends RitaglioError<'ritaglio/discovery'> {
  readonly moduleName = 'ritaglio/discovery'
  override name = 'LiteratureError'
}

function tokens(value: string): readonly string[] {
  return value.normalize('NFKC').toLowerCase().match(TOKEN) ?? []
}

function phraseKey(value: string): string {
  return tokens(value).join(' ')
}

function containsPhrase(haystack: readonly string[], needle: readonly string[]): boolean {
  if (needle.length === 0 || needle.length > haystack.length) {
    return false
  }

  return (' ' + haystack.join(' ') + ' ').includes(' ' + needle.join(' ') + ' ')
}

function termsOf(value: readonly string[] | undefined): readonly string[] {
  if (value === undefined) {
    return []
  }

  if (!Array.isArray(value)) {
    throw new LiteratureError('invalidOptions', 'Expected terms to be a list of strings.')
  }

  const seen = new Set<string>()
  const terms: string[] = []

  for (const entry of value) {
    if (typeof entry !== 'string') {
      throw new LiteratureError('invalidOptions', 'Expected every term to be a string.')
    }

    const key = phraseKey(entry)

    if (key.length === 0 || seen.has(key)) {
      continue
    }

    seen.add(key)
    terms.push(entry)
  }

  return terms
}

function limitOf(value: number | undefined): number | undefined {
  if (value === undefined) {
    return undefined
  }

  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new LiteratureError('invalidOptions', 'Expected limit to be a non-negative integer.')
  }

  return value
}

function seedIdsOf(graph: DiscoveryResult): readonly string[] {
  const seeds: string[] = []
  const seen = new Set<string>()

  for (const edge of graph.edges) {
    if (edge.relation !== SEED_RELATION || seen.has(edge.target)) {
      continue
    }

    seen.add(edge.target)
    seeds.push(edge.target)
  }

  return seeds
}

function isCitationRelation(value: string): value is CitationRelation {
  return CITATION_RELATIONS.has(value)
}

/** Only `references` and `cited-by` edges carry citation distance; link and search edges never do. */
function citationAdjacency(graph: DiscoveryResult): ReadonlyMap<string, readonly string[]> {
  const adjacency = new Map<string, string[]>()

  for (const edge of graph.edges) {
    if (!CITATION_RELATIONS.has(edge.relation) || edge.parent === undefined) {
      continue
    }

    const targets = adjacency.get(edge.parent)

    if (targets) {
      targets.push(edge.target)
    } else {
      adjacency.set(edge.parent, [edge.target])
    }
  }

  return adjacency
}

/** One breadth-first walk per seed, so cycles settle and every node keeps its shortest observed distance. */
function citationDistances(
  seeds: readonly string[],
  adjacency: ReadonlyMap<string, readonly string[]>,
): ReadonlyMap<string, readonly { readonly id: string; readonly depth: number }[]> {
  const reached = new Map<string, { id: string; depth: number }[]>()

  for (const seed of seeds) {
    const visited = new Set<string>([seed])
    const queue: { readonly id: string; readonly depth: number }[] = [{ id: seed, depth: 0 }]

    for (let index = 0; index < queue.length; index++) {
      const current = queue[index]

      if (current === undefined) {
        continue
      }

      if (current.depth > 0) {
        const entries = reached.get(current.id)

        if (entries) {
          entries.push({ id: seed, depth: current.depth })
        } else {
          reached.set(current.id, [{ id: seed, depth: current.depth }])
        }
      }

      for (const next of adjacency.get(current.id) ?? []) {
        if (!visited.has(next)) {
          visited.add(next)
          queue.push({ id: next, depth: current.depth + 1 })
        }
      }
    }
  }

  return reached
}

function searchQueriesOf(graph: DiscoveryResult): ReadonlyMap<string, readonly string[]> {
  const queries = new Map<string, string[]>()

  for (const edge of graph.edges) {
    if (edge.relation !== SEARCH_RELATION || edge.evidence === undefined) {
      continue
    }

    const evidence = queries.get(edge.target)

    if (evidence) {
      if (!evidence.includes(edge.evidence)) {
        evidence.push(edge.evidence)
      }
    } else {
      queries.set(edge.target, [edge.evidence])
    }
  }

  return queries
}

function scoreOf(
  node: DiscoveryNode,
  terms: readonly string[],
  citationSeeds: readonly { readonly id: string; readonly depth: number }[],
  searchQueries: readonly string[],
): { readonly score: number; readonly matchedTerms: readonly string[] } {
  const title = tokens(node.title ?? '')
  const abstract = tokens(node.abstract ?? '')
  const matchedTerms: string[] = []

  let score = 0

  for (const term of terms) {
    const needle = tokens(term)

    if (containsPhrase(title, needle)) {
      score += TITLE_SCORE
      matchedTerms.push(term)
    } else if (containsPhrase(abstract, needle)) {
      score += ABSTRACT_SCORE
      matchedTerms.push(term)
    }
  }

  for (const seed of citationSeeds) {
    score += seed.depth === 1 ? DIRECT_SEED_SCORE : FAR_SEED_SCORE
  }

  score += searchQueries.length * SEARCH_SCORE

  return { score, matchedTerms }
}

/**
 * Ranks a discovery graph by the terms it matched, the citation paths a seed reaches it by, and the search evidence
 * that reported it. Seeds are not ranked, unkept nodes are not returned, and an unkept bridge still carries a path. A
 * text-only hit with no citation path is ranked too. Ties keep the graph's node order.
 */
export function rankLiterature(graph: DiscoveryResult, options: LiteratureRankOptions = {}): RankedLiterature[] {
  const terms = termsOf(options.terms)
  const limit = limitOf(options.limit)
  const seeds = seedIdsOf(graph)
  const seedSet = new Set(seeds)
  const reached = citationDistances(seeds, citationAdjacency(graph))
  const searchQueries = searchQueriesOf(graph)
  const ranked: RankedLiterature[] = []

  for (const node of graph.nodes) {
    if (!node.kept || seedSet.has(node.id)) {
      continue
    }

    const citationSeeds = reached.get(node.id) ?? []
    const queries = searchQueries.get(node.id) ?? []
    const { score, matchedTerms } = scoreOf(node, terms, citationSeeds, queries)

    ranked.push({
      node,
      score,
      matchedTerms,
      citationSeeds: citationSeeds.map((seed) => ({ id: seed.id, depth: seed.depth })),
      searchQueries: [...queries],
    })
  }

  ranked.sort((left, right) => right.score - left.score)

  return limit === undefined ? ranked : ranked.slice(0, limit)
}

function edgeKey(edge: DiscoveryEdge): string {
  return JSON.stringify([edge.parent ?? '', edge.provider ?? '', edge.relation, edge.evidence ?? '', edge.target])
}

function focalOf(graph: DiscoveryResult, idOrUrl: string): DiscoveryNode | undefined {
  const exact = graph.nodes.find(
    (node) => node.id === idOrUrl || node.url === idOrUrl || (node.aliases?.includes(idOrUrl) ?? false),
  )

  if (exact) {
    return exact
  }

  const key = identityKey(idOrUrl)

  return key === undefined
    ? undefined
    : graph.nodes.find(
        (node) =>
          node.id === key || identityKey(node.url) === key || node.aliases?.some((alias) => identityKey(alias) === key),
      )
}

/**
 * The papers the focal paper cites and the papers that cite it. Pass its ID, URL, or an equivalent URL spelling.
 */
export function literatureNeighbors(graph: DiscoveryResult, idOrUrl: string): LiteratureNeighbor[] {
  const focal = focalOf(graph, idOrUrl)

  if (focal === undefined) {
    return []
  }

  const byId = new Map(graph.nodes.map((node) => [node.id, node]))
  const groups = new Map<string, { node: DiscoveryNode; relation: CitationRelation; edges: DiscoveryEdge[] }>()
  const seen = new Set<string>()

  for (const edge of graph.edges) {
    if (!isCitationRelation(edge.relation) || edge.parent === undefined) {
      continue
    }

    const parent = byId.get(edge.parent)
    const target = byId.get(edge.target)

    if (parent === undefined || target === undefined || parent.id === target.id) {
      continue
    }

    let related: DiscoveryNode | undefined
    let relation: CitationRelation

    if (parent.id === focal.id) {
      related = target
      relation = edge.relation
    } else if (target.id === focal.id) {
      related = parent
      relation = edge.relation === 'references' ? 'cited-by' : 'references'
    } else {
      continue
    }

    if (related.id === focal.id) {
      continue
    }

    const key = related.id + '\n' + relation
    const identity = key + '\n' + edgeKey(edge)

    if (seen.has(identity)) {
      continue
    }

    seen.add(identity)

    const group = groups.get(key)

    if (group) {
      group.edges.push(edge)
    } else {
      groups.set(key, { node: related, relation, edges: [edge] })
    }
  }

  const neighbors: LiteratureNeighbor[] = []

  for (const node of graph.nodes) {
    for (const relation of ['references', 'cited-by'] as const) {
      const group = groups.get(node.id + '\n' + relation)

      if (group) {
        neighbors.push(group)
      }
    }
  }

  return neighbors
}
