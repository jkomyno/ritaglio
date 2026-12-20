import { DomUtils } from 'htmlparser2'
import { parseJson } from './json'
import { asRecord } from './record'

import type { Child } from './html-markdown/dom'

/**
 * Every node of a page's JSON-LD, in page order: each script's value, the items of an array, and the nodes of a
 * `@graph`. A malformed script is skipped, since independent scripts may hold broken publisher data.
 */
export function linkedData(nodes: Child[]): Record<string, unknown>[] {
  const scripts = DomUtils.findAll(
    (node) => node.name === 'script' && node.attribs.type?.toLowerCase() === 'application/ld+json',
    nodes,
  )
  const entries: Record<string, unknown>[] = []

  function add(value: unknown): void {
    if (Array.isArray(value)) {
      value.forEach(add)
      return
    }

    const entry = asRecord(value)

    if (entry) {
      entries.push(entry)

      if (Array.isArray(entry['@graph'])) {
        entry['@graph'].forEach(add)
      }
    }
  }

  for (const script of scripts) {
    try {
      add(parseJson(DomUtils.textContent(script)))
    } catch {
      // Independent JSON-LD scripts may contain malformed publisher data.
    }
  }

  return entries
}
