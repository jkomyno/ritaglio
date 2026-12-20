import { employmentOf, placeOf } from '../../internal/job-facts'
import { boolean, entries, object, string, transform, withDefault } from '../../internal/parse'
import { api, type Reader } from '../readers'

const text = transform(string, (value) => value.trim() || undefined)
const optionalText = withDefault(text, undefined)
const label = withDefault(object({ label: optionalText }), { label: undefined })
const posting = object({
  name: text,
  company: withDefault(object({ name: optionalText }), { name: undefined }),
  location: withDefault(
    object({
      fullLocation: optionalText,
      remote: withDefault(boolean, false),
      hybrid: withDefault(boolean, false),
    }),
    { fullLocation: undefined, remote: false, hybrid: false },
  ),
  releasedDate: optionalText,
  typeOfEmployment: label,
  department: label,
  function: label,
  postingUrl: optionalText,
  applyUrl: optionalText,
  jobAd: object({ sections: entries(object({ title: optionalText, text: withDefault(string, '') })) }),
})

/** SmartRecruiters' two workplace flags. It states both, so a posting with neither is on site. */
const WORKPLACES = [
  ['remote', 'remote'],
  ['hybrid', 'hybrid'],
] as const

/** SmartRecruiters' Posting API, which serves the posting's sections under their own titles. */
export const smartrecruiters: Reader = api(
  ({ company = '', id = '' }) =>
    'https://api.smartrecruiters.com/v1/companies/' + encodeURIComponent(company) + '/postings/' + id,
  posting,
  (job) => ({
    title: job.name,
    company: job.company.name,
    html: job.jobAd.sections
      .filter(([, section]) => section.text.trim())
      .map(([, section]) => (section.title ? '<h2>' + section.title + '</h2>' : '') + section.text)
      .join(''),
    locations: [placeOf(job.location.fullLocation)].filter((name) => name !== undefined),
    workplace: WORKPLACES.find(([flag]) => job.location[flag])?.[1] ?? 'onSite',
    employment: employmentOf(job.typeOfEmployment.label),
    department: job.department.label ?? job.function.label,
    publishedAt: job.releasedDate,
    canonicalUrl: job.postingUrl,
    applyUrl: job.applyUrl,
  }),
)
