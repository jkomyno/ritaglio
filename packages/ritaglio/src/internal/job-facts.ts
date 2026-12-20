/** Where the work happens. */
export type JobWorkplace = 'onSite' | 'hybrid' | 'remote'

/** The kind of contract. */
export type JobEmployment = 'fullTime' | 'partTime' | 'contract' | 'temporary' | 'internship'

/** The span of time a salary figure pays for. */
export type JobSalaryPeriod = 'hour' | 'day' | 'week' | 'month' | 'year'

/** The pay a posting states. `text` is always set, and the figures are set when the board states them as numbers. */
export interface JobSalary {
  /** The range as the board shows it, or as Ritaglio writes it from the figures, such as `$244k – $305k`. */
  text: string
  /** ISO 4217 code, such as `USD`. */
  currency?: string
  min?: number
  max?: number
  period?: JobSalaryPeriod
}

/** What a job posting states about the job, beyond its text. Each field is absent when the posting does not say. */
export interface JobFacts {
  /** The hiring company, as the board names it. */
  company?: string
  companyLogoUrl?: string
  /** Places the job is based in, in the board's order. Empty when the posting names none. */
  locations: string[]
  workplace?: JobWorkplace
  employment?: JobEmployment
  /** The team or department, as the board names it. */
  department?: string
  salary?: JobSalary
  publishedAt?: string
  /** When the posting closes. */
  validThrough?: string
  applyUrl?: string
}

/** A board's label for a value, as a key: lowercase letters only, so `FULL_TIME`, `Full-time` and `fullTime` agree. */
function labelKey(label: string): string {
  return label.toLowerCase().replace(/[^a-z]/g, '')
}

/**
 * Looks a board's label up in `table`: the whole label first, then its longest prefix in the table, so
 * `fulltime_permanent` reads as `fulltime`.
 */
function lookup<Value>(table: Readonly<Record<string, Value>>, label: string | undefined): Value | undefined {
  const key = label === undefined ? '' : labelKey(label)
  const prefix = Object.keys(table)
    .filter((entry) => key.startsWith(entry))
    .toSorted((a, b) => b.length - a.length)[0]

  return key ? (table[key] ?? (prefix === undefined ? undefined : table[prefix])) : undefined
}

const EMPLOYMENT: Readonly<Record<string, JobEmployment>> = {
  full: 'fullTime',
  fulltime: 'fullTime',
  permanent: 'fullTime',
  part: 'partTime',
  parttime: 'partTime',
  contract: 'contract',
  contractor: 'contract',
  freelance: 'contract',
  temporary: 'temporary',
  temp: 'temporary',
  seasonal: 'temporary',
  fixedterm: 'temporary',
  intern: 'internship',
  internship: 'internship',
}

const WORKPLACE: Readonly<Record<string, JobWorkplace>> = {
  onsite: 'onSite',
  inoffice: 'onSite',
  office: 'onSite',
  hybrid: 'hybrid',
  remote: 'remote',
  telecommute: 'remote',
  fullyremote: 'remote',
}

const PERIOD: Readonly<Record<string, JobSalaryPeriod>> = {
  hour: 'hour',
  hourly: 'hour',
  perhour: 'hour',
  day: 'day',
  daily: 'day',
  perday: 'day',
  week: 'week',
  weekly: 'week',
  perweek: 'week',
  month: 'month',
  monthly: 'month',
  permonth: 'month',
  year: 'year',
  yearly: 'year',
  annual: 'year',
  annually: 'year',
  peryear: 'year',
}

/** Currency signs as boards write them before a figure. */
const CURRENCY_SIGNS: Readonly<Record<string, string>> = { $: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY', '₹': 'INR' }

/** Multipliers a board writes after a figure, as in `$244k`. */
const MAGNITUDES: Readonly<Record<string, number>> = { '': 1, k: 1000, m: 1_000_000 }

export function employmentOf(label: string | undefined): JobEmployment | undefined {
  return lookup(EMPLOYMENT, label)
}

export function workplaceOf(label: string | undefined): JobWorkplace | undefined {
  return lookup(WORKPLACE, label)
}

export function salaryPeriodOf(label: string | undefined): JobSalaryPeriod | undefined {
  return lookup(PERIOD, label)
}

/** The places among `parts` as one location: each part once, in order, empty parts left out. */
export function placeOf(...parts: (string | undefined)[]): string | undefined {
  const words = [...new Set(parts.flatMap((part) => part?.split(',') ?? []).map((part) => part.trim()))].filter(Boolean)

  return words.length > 0 ? words.join(', ') : undefined
}

/** A salary whose figures the board states. `text` is written from them. */
export function salaryOf(
  currency: string | undefined,
  min: number | undefined,
  max: number | undefined,
  period: JobSalaryPeriod | undefined,
): JobSalary | undefined {
  const figures = [min, max].filter((figure): figure is number => figure !== undefined && figure > 0)

  if (figures.length === 0) {
    return undefined
  }

  const format = (figure: number) =>
    currency && Intl.supportedValuesOf('currency').includes(currency)
      ? new Intl.NumberFormat('en', { style: 'currency', currency, maximumFractionDigits: 0 }).format(figure)
      : new Intl.NumberFormat('en', { maximumFractionDigits: 0 }).format(figure) + (currency ? ' ' + currency : '')
  const text = [...new Set(figures)].map(format).join(' – ') + (period ? ' per ' + period : '')

  return {
    text,
    ...(currency && { currency }),
    ...(min !== undefined && min > 0 && { min }),
    ...(max !== undefined && max > 0 && { max }),
    ...(period && { period }),
  }
}

/** A range of pay in prose, such as `$160,000 - $250,000 USD` or `€60k to €75k`. */
const PAY_RANGE = /[$€£¥₹]\s?\d[\d,.]*\s?[km]?\b\s*(?:-|–|—|to)\s*[$€£¥₹]?\s?\d[\d,.]*\s?[km]?\b(?:\s?[A-Z]{3}\b)?/i

/** Words that make a line about pay, so a range of funding or revenue elsewhere is not read as one. */
const PAY_WORDS = /\b(?:salary|pay|compensation|wage|OTE)\b/i

/**
 * The pay a posting states only in its text: the first range on a line that speaks of pay, such as "Base salary
 * range: $160,000 - $250,000 USD". Its period is the one the line names, as in "annual" or "per hour".
 */
export function salaryInText(text: string): JobSalary | undefined {
  const line = text.split('\n').find((candidate) => PAY_WORDS.test(candidate) && PAY_RANGE.test(candidate))
  const range = line && PAY_RANGE.exec(line)?.[0]
  const period =
    line && /\b(hourly|daily|weekly|monthly|yearly|annual(?:ly)?|per (?:hour|day|week|month|year))\b/i.exec(line)?.[1]
  const salary = salaryFromText(range)

  return salary && { ...salary, ...(salaryPeriodOf(period) && { period: salaryPeriodOf(period) }) }
}

/** The workplace that places name, as Greenhouse's "Remote - EMEA" or "Hybrid" do. The first place that names one wins. */
export function workplaceOfPlaces(locations: readonly string[]): JobWorkplace | undefined {
  return locations.map((location) => workplaceOf(location.split(/[\s,(–-]/)[0])).find(Boolean)
}

/** A salary a board shows only as text, such as `$244k – $305k`. The figures are read when the text is that simple. */
export function salaryFromText(text: string | undefined): JobSalary | undefined {
  const shown = text?.replace(/\s+/g, ' ').trim()

  if (!shown) {
    return undefined
  }

  const figures = [...shown.matchAll(/([$€£¥₹])?\s?(\d[\d,.]*)\s?([km])?\b/gi)]
  const currency = figures.map(([, sign]) => sign && CURRENCY_SIGNS[sign]).find(Boolean)
  const [min, max] = figures.map(
    ([, , digits = '', magnitude = '']) =>
      Number(digits.replaceAll(',', '')) * (MAGNITUDES[magnitude.toLowerCase()] ?? 1),
  )
  const period = salaryPeriodOf(/\b(?:per|an?|\/)\s?(hour|day|week|month|year)\b/i.exec(shown)?.[1])

  return {
    text: shown,
    ...(currency && { currency }),
    ...(min !== undefined && Number.isFinite(min) && { min }),
    ...(max !== undefined && Number.isFinite(max) && { max }),
    ...(period && { period }),
  }
}
