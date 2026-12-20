import { webUrl } from '../internal/url'

import type { UrlReferenceOf } from '../internal/reference'

/** The job boards whose posting URLs Ritaglio recognizes and reads through the board's own data. */
export const JOB_BOARDS = [
  'ashby',
  'gem',
  'greenhouse',
  'lever',
  'recruitee',
  'smartrecruiters',
  'teamtailor',
  'wellfound',
  'workable',
  'workday',
  'ycombinator',
] as const

export type JobBoard = (typeof JOB_BOARDS)[number]

/**
 * Each board's posting URLs, matched against the host and the path joined, as in `jobs.lever.co/palantir/<id>`. The
 * named groups are what the board's reader needs to find the posting.
 */
const POSTING_URLS: { readonly [B in JobBoard]: RegExp } = {
  ashby:
    /^jobs\.ashbyhq\.com\/(?<company>[^/]+)\/(?<id>[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})(?:\/|$)/i,
  gem: /^jobs\.gem\.com\/(?<company>[^/]+)\/(?<id>[^/]+)\/?$/,
  greenhouse: /^(?:job-)?boards\.greenhouse\.io\/(?<company>(?!embed\/)[^/]+)\/jobs\/(?<id>\d+)(?:\/|$)/,
  lever: /^jobs\.(?:(?<region>eu)\.)?lever\.co\/(?<company>[^/]+)\/(?<id>[\da-f-]{36})(?:\/|$)/i,
  recruitee: /^(?<company>[\w-]+)\.recruitee\.com\/o\/(?<id>[^/]+)\/?$/,
  smartrecruiters: /^jobs\.smartrecruiters\.com\/(?<company>[^/]+)\/(?<id>\d+)(?:-[^/]*)?\/?$/,
  teamtailor: /^(?<company>[\w-]+)\.teamtailor\.com\/(?:[a-z]{2}\/)?jobs\/(?<id>\d+)(?:-[^/]*)?\/?$/,
  wellfound: /^(?:www\.)?wellfound\.com\/jobs\/(?<id>\d+)(?:-[^/]*)?\/?$/,
  workable: /^apply\.workable\.com\/(?<company>[^/]+)\/j\/(?<id>[\dA-F]+)(?:\/|$)/,
  workday:
    /^(?<company>[\w-]+)\.wd\d+\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?[^/]+\/job\/(?:.+\/)?(?<id>[^/]+)\/?$/,
  ycombinator: /^(?:www\.)?ycombinator\.com\/companies\/(?<company>[^/]+)\/jobs\/(?<id>[\dA-Za-z]+)(?:-[^/]*)?\/?$/,
}

/** A posting URL on a known board, with what its path says. */
export interface BoardMatch {
  readonly board: JobBoard
  readonly url: string
  /** The named groups of the board's URL pattern, such as `company` and `id`. */
  readonly groups: Readonly<Record<string, string>>
}

/** The board a posting URL belongs to. `undefined` for any other URL, such as a company's own careers page. */
export function matchBoard(input: string): BoardMatch | undefined {
  const url = webUrl(input)

  if (!url) {
    return undefined
  }

  const { hostname, pathname } = new URL(url)
  const target = hostname.toLowerCase() + pathname

  for (const board of JOB_BOARDS) {
    const groups = POSTING_URLS[board].exec(target)?.groups

    if (groups) {
      return { board, url, groups: Object.fromEntries(Object.entries(groups).filter(([, value]) => value)) }
    }
  }

  return undefined
}

/**
 * Matches a posting URL on a job board Ritaglio knows. A company's own careers page is not matched here, because
 * nothing in its URL says it is a job: `extractJob` still reads it, and `extractArticle` returns its `job` facts.
 */
export function matchJobUrl(input: string): UrlReferenceOf<'job'> | undefined {
  const match = matchBoard(input)

  return match
    ? {
        source: 'job',
        key: 'job:' + match.board + ':' + Object.values(match.groups).join('/'),
        url: match.url,
        board: match.board,
      }
    : undefined
}
