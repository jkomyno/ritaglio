import { employmentOf, placeOf, workplaceOf } from '../../internal/job-facts'
import { array, object, string, transform, withDefault } from '../../internal/parse'
import { all, api, type Reader } from '../readers'

const text = transform(string, (value) => value.trim() || undefined)
const optionalText = withDefault(text, undefined)
const place = object({ city: optionalText, region: optionalText, country: optionalText })
const posting = object({
  title: text,
  description: withDefault(string, ''),
  requirements: withDefault(string, ''),
  benefits: withDefault(string, ''),
  locations: withDefault(array(place), []),
  workplace: optionalText,
  type: optionalText,
  department: withDefault(array(text), []),
  published: optionalText,
})
const account = object({ name: optionalText, logo: optionalText })
const accountUrl = (company = '') => 'https://apply.workable.com/api/v1/accounts/' + encodeURIComponent(company)

/** A section of the posting under its own heading, left out when Workable sends it empty. */
function section(title: string, html: string): string {
  return /[^\s]/.test(html.replace(/<[^>]*>/g, '')) ? '<h2>' + title + '</h2>' + html : ''
}

/** Workable's careers API: the posting, and the account that names the company. */
export const workable: Reader = all(
  api(
    ({ company = '', id = '' }) => accountUrl(company).replace('/v1/', '/v2/') + '/jobs/' + id,
    posting,
    (job, { groups: { company = '', id = '' } }) => {
      const postingUrl = 'https://apply.workable.com/' + company + '/j/' + id + '/'

      return {
        title: job.title,
        html: job.description + section('Requirements', job.requirements) + section('Benefits', job.benefits),
        locations: job.locations
          .map((location) => placeOf(location.city, location.region, location.country))
          .filter((name) => name !== undefined),
        workplace: workplaceOf(job.workplace),
        employment: employmentOf(job.type),
        department: job.department[0],
        publishedAt: job.published,
        canonicalUrl: postingUrl,
        applyUrl: postingUrl + 'apply/',
      }
    },
  ),
  api(
    ({ company }) => accountUrl(company),
    account,
    ({ name, logo }) => ({ company: name, companyLogoUrl: logo }),
  ),
)
