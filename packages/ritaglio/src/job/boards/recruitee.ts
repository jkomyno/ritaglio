import { employmentOf, placeOf, salaryOf, salaryPeriodOf } from '../../internal/job-facts'
import { array, boolean, number, object, string, transform, withDefault } from '../../internal/parse'
import { api, type Reader } from '../readers'

const text = transform(string, (value) => value.trim() || undefined)
const optionalText = withDefault(text, undefined)
const offer = object({
  title: text,
  companyName: optionalText,
  description: withDefault(string, ''),
  requirements: withDefault(string, ''),
  locations: withDefault(array(object({ city: optionalText, state: optionalText, country: optionalText })), []),
  remote: withDefault(boolean, false),
  hybrid: withDefault(boolean, false),
  onSite: withDefault(boolean, false),
  employmentTypeCode: optionalText,
  department: optionalText,
  publishedAt: optionalText,
  closeAt: optionalText,
  salary: withDefault(
    object({
      min: withDefault(number, undefined),
      max: withDefault(number, undefined),
      currency: optionalText,
      period: optionalText,
    }),
    undefined,
  ),
  careersUrl: optionalText,
  careersApplyUrl: optionalText,
})

/** Which of Recruitee's three workplace flags is set, in the order a posting with several reads them. */
const WORKPLACES = [
  ['remote', 'remote'],
  ['hybrid', 'hybrid'],
  ['onSite', 'onSite'],
] as const

/** Recruitee's careers site API, which serves an offer by its slug. */
export const recruitee: Reader = api(
  ({ company = '', id = '' }) => 'https://' + company + '.recruitee.com/api/offers/' + encodeURIComponent(id),
  object({ offer }),
  ({ offer: job }) => ({
    title: job.title,
    company: job.companyName,
    html: job.description + (job.requirements.trim() ? '<h2>Requirements</h2>' + job.requirements : ''),
    locations: job.locations
      .map((location) => placeOf(location.city, location.state, location.country))
      .filter((name) => name !== undefined),
    workplace: WORKPLACES.find(([flag]) => job[flag])?.[1],
    employment: employmentOf(job.employmentTypeCode),
    department: job.department,
    salary:
      job.salary && salaryOf(job.salary.currency, job.salary.min, job.salary.max, salaryPeriodOf(job.salary.period)),
    publishedAt: job.publishedAt,
    validThrough: job.closeAt,
    canonicalUrl: job.careersUrl,
    applyUrl: job.careersApplyUrl,
  }),
)
