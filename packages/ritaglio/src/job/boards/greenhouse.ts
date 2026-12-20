import { DomUtils, parseDocument } from 'htmlparser2'
import { salaryOf, salaryPeriodOf } from '../../internal/job-facts'
import { array, number, object, string, transform, withDefault } from '../../internal/parse'
import { all, api, page, type PageExtractor, type Reader } from '../readers'

const text = transform(string, (value) => value.trim() || undefined)
const optionalText = withDefault(text, undefined)
const range = object({ minCents: number, maxCents: number, currencyType: optionalText, title: optionalText })
const posting = object({
  title: text,
  companyName: optionalText,
  /** The posting as HTML whose markup is escaped once more. */
  content: text,
  absoluteUrl: optionalText,
  firstPublished: optionalText,
  location: withDefault(object({ name: optionalText }), undefined),
  offices: withDefault(array(object({ name: text })), []),
  departments: withDefault(array(object({ name: text })), []),
  payInputRanges: withDefault(array(range), []),
})

/** Greenhouse's Job Board API, which serves each posting with its company, offices, and pay ranges. */
const greenhouseApi: Reader = api(
  ({ company = '', id = '' }) =>
    'https://boards-api.greenhouse.io/v1/boards/' +
    encodeURIComponent(company) +
    '/jobs/' +
    id +
    '?pay_transparency=true',
  posting,
  (job) => {
    const [pay] = job.payInputRanges

    return {
      title: job.title,
      company: job.companyName,
      html: DomUtils.textContent(parseDocument(job.content).children),
      locations:
        job.offices.length > 0
          ? job.offices.map(({ name }) => name)
          : [job.location?.name].filter((name) => name !== undefined),
      department: job.departments[0]?.name,
      // Greenhouse states no period. Its range titles say one, as in "Annual Base Salary Range".
      salary: pay && salaryOf(pay.currencyType, pay.minCents / 100, pay.maxCents / 100, salaryPeriodOf(pay.title)),
      publishedAt: job.firstPublished,
      canonicalUrl: job.absoluteUrl,
      applyUrl: job.absoluteUrl,
    }
  },
)

/** The posting's page, whose preview image is the logo of the company's board. The API has no logo. */
const boardLogo: PageExtractor = (board) => ({ companyLogoUrl: board.meta('og:image') })

export const greenhouse: Reader = all(greenhouseApi, page(boardLogo))
