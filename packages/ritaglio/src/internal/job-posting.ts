import { textHtml } from './declared-text'
import { employmentOf, placeOf, salaryOf, salaryPeriodOf, workplaceOf, type JobFacts } from './job-facts'
import { many, number, object, oneOf, parse, string, transform, unknown, withDefault } from './parse'

/** A schema.org `JobPosting`: the posting's text as HTML, its title, and the facts it states. */
export interface DeclaredJob extends JobFacts {
  title?: string
  html: string
}

const text = transform(string, (value) => value.trim() || undefined)
const optionalText = withDefault(text, undefined)
/** A name written as text or as an object with a `name`, as schema.org allows for a country or an organization. */
const named = oneOf(
  text,
  transform(object({ name: text }), ({ name }) => name),
)
const imageUrl = oneOf(
  text,
  transform(object({ url: text }), ({ url }) => url),
)
const address = oneOf(
  text,
  transform(
    object({
      addressLocality: optionalText,
      addressRegion: optionalText,
      addressCountry: withDefault(named, undefined),
    }),
    ({ addressLocality, addressRegion, addressCountry }) => placeOf(addressLocality, addressRegion, addressCountry),
  ),
)
const place = transform(object({ address }), ({ address: value }) => value)
const figure = oneOf(
  number,
  transform(string, (value) => (Number.isFinite(Number(value)) ? Number(value) : undefined)),
)
/** A `QuantitativeValue`, or a bare figure, as a range and the unit it is paid per. */
const amount = oneOf(
  transform(figure, (value) => ({ min: value, max: value, unit: undefined })),
  transform(
    object({
      minValue: withDefault(figure, undefined),
      maxValue: withDefault(figure, undefined),
      value: withDefault(figure, undefined),
      unitText: optionalText,
    }),
    ({ minValue, maxValue, value, unitText }) => ({ min: minValue ?? value, max: maxValue ?? value, unit: unitText }),
  ),
)
const baseSalary = transform(object({ currency: optionalText, value: amount }), ({ currency, value }) =>
  salaryOf(currency, value.min, value.max, salaryPeriodOf(value.unit)),
)
const jobPosting = object({
  '@type': transform(unknown, (type) => ([type].flat().includes('JobPosting') ? 'JobPosting' : undefined)),
  title: optionalText,
  /** The whole posting, as HTML or as plain lines. */
  description: text,
  datePosted: optionalText,
  validThrough: optionalText,
  employmentType: many(text),
  jobLocationType: optionalText,
  jobLocation: many(place),
  applicantLocationRequirements: many(named),
  hiringOrganization: withDefault(
    oneOf(
      transform(text, (name) => ({ name, logo: undefined })),
      object({ name: optionalText, logo: withDefault(imageUrl, undefined) }),
    ),
    undefined,
  ),
  baseSalary: withDefault(baseSalary, undefined),
})

/** The first `JobPosting` among a page's JSON-LD nodes. */
export function declaredJob(nodes: unknown[]): DeclaredJob | undefined {
  for (const node of nodes) {
    const posting = parse(jobPosting, node).value

    if (posting) {
      const locations = posting.jobLocation.length > 0 ? posting.jobLocation : posting.applicantLocationRequirements
      const facts: JobFacts = {
        company: posting.hiringOrganization?.name,
        companyLogoUrl: posting.hiringOrganization?.logo,
        locations: [...new Set(locations)],
        workplace: workplaceOf(posting.jobLocationType),
        employment: posting.employmentType.map(employmentOf).find(Boolean),
        salary: posting.baseSalary,
        publishedAt: posting.datePosted,
        validThrough: posting.validThrough,
      }

      return { ...facts, title: posting.title, html: textHtml(posting.description) }
    }
  }

  return undefined
}
