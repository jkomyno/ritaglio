import { parseDocument } from 'htmlparser2'
import { renderContent } from '../internal/html-markdown/render'
import { escapeMarkdown } from '../internal/markdown'
import { compact } from '../internal/record'
import { JobError } from './error'

import type { ExtractionEnvelope } from '../internal/extraction'
import { salaryInText, workplaceOfPlaces } from '../internal/job-facts'

import type { JobEmployment, JobFacts, JobWorkplace } from '../internal/job-facts'
import type { Finding } from './readers'
import type { JobBoard } from './url'

/** A job posting: its text as Markdown, and what it states about the job as fields. */
export interface JobExtraction extends ExtractionEnvelope<'job'>, JobFacts {
  /** The board the posting is on. Absent for a company's own careers page that declares a `JobPosting`. */
  board?: JobBoard
}

const WORKPLACE_LABELS: { readonly [W in JobWorkplace]: string } = {
  onSite: 'On-site',
  hybrid: 'Hybrid',
  remote: 'Remote',
}

const EMPLOYMENT_LABELS: { readonly [E in JobEmployment]: string } = {
  fullTime: 'Full-time',
  partTime: 'Part-time',
  contract: 'Contract',
  temporary: 'Temporary',
  internship: 'Internship',
}

/** The facts written above the posting's text, in this order, each only when the posting states it. */
const FACT_LINES: readonly (readonly [label: string, value: (facts: JobFacts) => string | undefined])[] = [
  ['Company', (facts) => facts.company],
  ['Location', (facts) => facts.locations.join('; ') || undefined],
  ['Workplace', (facts) => facts.workplace && WORKPLACE_LABELS[facts.workplace]],
  ['Employment', (facts) => facts.employment && EMPLOYMENT_LABELS[facts.employment]],
  ['Department', (facts) => facts.department],
  ['Salary', (facts) => facts.salary?.text],
  ['Posted', (facts) => facts.publishedAt?.slice(0, 10)],
  ['Closes', (facts) => facts.validThrough?.slice(0, 10)],
]

/**
 * A date as ISO 8601: a calendar date stays a date, and a timestamp becomes UTC, so postings from every board sort and
 * compare alike. `undefined` for a date `Date` cannot read.
 */
function isoDate(value: string | undefined): string | undefined {
  if (value === undefined || /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return value
  }

  const date = new Date(value)

  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined
}

/** What readers found, as the posting a caller receives. */
export function jobExtraction(finding: Finding, url: string, board: JobBoard | undefined): JobExtraction {
  const { title, html, canonicalUrl = url, locations = [], ...facts } = finding

  if (!title || html === undefined) {
    throw new JobError('invalidDocument', 'The page declares no job posting.')
  }

  const content = renderContent(parseDocument(html).children, canonicalUrl, canonicalUrl, title)

  if (!content.markdown.trim()) {
    throw new JobError('invalidDocument', 'The job posting has no text.')
  }

  const job: JobFacts = compact({
    ...facts,
    locations,
    workplace: facts.workplace ?? workplaceOfPlaces(locations),
    salary: facts.salary ?? salaryInText(content.markdown.replaceAll('**', '')),
    publishedAt: isoDate(facts.publishedAt),
    validThrough: isoDate(facts.validThrough),
  })
  const lines = FACT_LINES.flatMap(([label, value]) => {
    const shown = value(job)

    return shown ? ['- **' + label + ':** ' + escapeMarkdown(shown)] : []
  })

  return {
    source: 'job',
    canonicalUrl,
    citationUrl: canonicalUrl,
    title,
    markdown:
      ['# ' + escapeMarkdown(title), ...(lines.length > 0 ? [lines.join('\n')] : []), content.markdown.trim()].join(
        '\n\n',
      ) + '\n',
    links: content.links,
    images: content.images,
    ...(board && { board }),
    ...job,
  }
}
