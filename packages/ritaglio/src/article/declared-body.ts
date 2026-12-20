import { parseDocument } from 'htmlparser2'
import { descriptionHtml } from '../internal/declared-text'
import { declaredJob } from '../internal/job-posting'

import type { Child } from '../internal/html-markdown/dom'
import type { JobFacts } from '../internal/job-facts'

/** A page's text as the page declares it outside its body, with what the declaration says about it. */
export interface DeclaredBody {
  /** A `JobPosting`, which is the publisher's whole posting, or a description long enough to be the whole text. */
  from: 'posting' | 'description'
  /** The text as HTML nodes, which render as any article body does. */
  nodes: Child[]
  title?: string
  /** What a `JobPosting` states about the job. */
  job?: JobFacts
}

/**
 * The text a page declares outside its body: a `JobPosting` in its JSON-LD, or else a description long enough to be
 * the whole text.
 */
export function declaredBody(entries: unknown[], description: string | undefined): DeclaredBody | undefined {
  const posting = declaredJob(entries)

  if (posting) {
    const { title, html, ...job } = posting

    return { from: 'posting', nodes: parseDocument(html).children, title, job }
  }

  const html = descriptionHtml(description)

  return html === undefined ? undefined : { from: 'description', nodes: parseDocument(html).children }
}
