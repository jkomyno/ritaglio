import { extract } from '../index'
import { webUrl } from '../internal/url'
import { identityKey } from './walk'

import type { ExtractOptions, Extraction } from '../index'
import type { DiscoveryCandidate, DiscoveryContext, DiscoveryPage, DiscoveryProvider } from './types'

function sameResource(left: string | undefined, right: string | undefined): boolean {
  if (!left || !right) {
    return false
  }

  const key = identityKey(left)

  return key !== undefined && key === identityKey(right)
}

function isWorkItemComment(extraction: Extraction): boolean {
  return (
    extraction.source === 'github' &&
    'comment' in extraction &&
    extraction.comment !== undefined &&
    extraction.kind !== undefined
  )
}

/**
 * The expanded parent's identity. A selected GitHub comment is a different document from its unanchored issue, so its
 * citation URL becomes the source URL and the issue is never recorded as an alias. Every other extraction keeps its
 * canonical URL, with the citation URL added only when it names the same resource.
 */
function sourceOf(extraction: Extraction): DiscoveryCandidate {
  const canonical = webUrl(extraction.canonicalUrl)
  const citation = webUrl(extraction.citationUrl)
  const url = isWorkItemComment(extraction) && citation ? citation : (canonical ?? citation ?? extraction.citationUrl)
  const aliases = new Set<string>()

  for (const value of [canonical, citation]) {
    if (value && value !== url && sameResource(value, url)) {
      aliases.add(value)
    }
  }

  return {
    url,
    aliases: aliases.size > 0 ? [...aliases] : undefined,
    title: extraction.title,
  }
}

function matches(extraction: Extraction, source: DiscoveryCandidate, limit: number): DiscoveryPage {
  const links = extraction.links.filter((link) => !sameResource(link, source.url))

  return {
    matches: links.slice(0, limit).map((link) => ({
      candidate: { url: link },
      relation: 'link',
      evidence: extraction.citationUrl,
    })),
    source,
    truncated: links.length > limit,
  }
}

/**
 * A provider that expands candidates with Ritaglio's own extraction. Each outbound hyperlink of the extracted document
 * becomes a `link` match, with the extraction's citation URL as evidence. Extraction runs only through `context.fetch`
 * and `context.signal`, so requests share the run's budget and cancellation.
 */
export function linkProvider(options: ExtractOptions = {}): DiscoveryProvider {
  const settings: ExtractOptions = {
    article: options.article,
    x: options.x,
    reddit: options.reddit,
    huggingface: options.huggingface,
    youtube: options.youtube,
    // Only the README has links, so the other requests would spend the run's budget for nothing.
    github: { licenses: false, languages: false },
    sources: options.sources,
    env: options.env,
  }

  return {
    name: 'ritaglio',
    async expand(candidate: DiscoveryCandidate, context: DiscoveryContext): Promise<DiscoveryPage> {
      const extraction = await extract(candidate.url, {
        ...settings,
        fetch: context.fetch,
        signal: context.signal,
      })

      return matches(extraction, sourceOf(extraction), context.limit)
    },
  }
}
