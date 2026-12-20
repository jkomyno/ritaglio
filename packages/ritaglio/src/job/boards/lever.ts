import { employmentOf, salaryOf, salaryPeriodOf, workplaceOf } from '../../internal/job-facts'
import { array, number, object, string, transform, withDefault } from '../../internal/parse'
import { api, type Reader } from '../readers'

const text = transform(string, (value) => value.trim() || undefined)
const optionalText = withDefault(text, undefined)
const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const posting = object({
  text,
  description: withDefault(string, ''),
  lists: withDefault(array(object({ text: withDefault(string, ''), content: withDefault(string, '') })), []),
  additional: withDefault(string, ''),
  categories: withDefault(
    object({
      commitment: optionalText,
      location: optionalText,
      team: optionalText,
      department: optionalText,
      allLocations: withDefault(array(text), []),
    }),
    { commitment: undefined, location: undefined, team: undefined, department: undefined, allLocations: [] },
  ),
  workplaceType: optionalText,
  salaryRange: withDefault(
    object({
      min: withDefault(number, undefined),
      max: withDefault(number, undefined),
      currency: optionalText,
      interval: optionalText,
    }),
    undefined,
  ),
  createdAt: withDefault(
    transform(number, (milliseconds) => new Date(milliseconds).toISOString()),
    undefined,
  ),
  hostedUrl: optionalText,
  applyUrl: optionalText,
})

/**
 * Lever's postings API, which states the workplace, team, and pay that the posting's page leaves out of its
 * `JobPosting`. It does not name the company, which the page does.
 */
export const lever: Reader = api(
  ({ region, company = '', id = '' }) =>
    'https://api.' + (region ? region + '.' : '') + 'lever.co/v0/postings/' + encodeURIComponent(company) + '/' + id,
  posting,
  (job) => ({
    title: job.text,
    // Lever writes a blank line as a `<div><br></div>`, which is no paragraph of its own, and separates paragraphs
    // inside one `<div>` with two `<br>`s, which are a paragraph break and not two line breaks.
    html: (
      job.description +
      job.lists.map((list) => '<h3>' + escape(list.text) + '</h3><ul>' + list.content + '</ul>').join('') +
      job.additional
    )
      .replaceAll(/<div>\s*<br\s*\/?>\s*<\/div>/g, '')
      .replaceAll(/(?:<br\s*\/?>\s*){2,}/g, '</div><div>'),
    locations:
      job.categories.allLocations.length > 0
        ? job.categories.allLocations
        : [job.categories.location].filter((name) => name !== undefined),
    workplace: workplaceOf(job.workplaceType),
    employment: employmentOf(job.categories.commitment),
    department: job.categories.team ?? job.categories.department,
    salary:
      job.salaryRange &&
      salaryOf(
        job.salaryRange.currency,
        job.salaryRange.min,
        job.salaryRange.max,
        salaryPeriodOf(job.salaryRange.interval),
      ),
    publishedAt: job.createdAt,
    canonicalUrl: job.hostedUrl,
    applyUrl: job.applyUrl,
  }),
)
