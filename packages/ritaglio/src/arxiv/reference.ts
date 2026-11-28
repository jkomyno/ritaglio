export type ArxivErrorCode =
  | 'invalid_url'
  | 'paper_unavailable'
  | 'rate_limited'
  | 'upstream_failure'
  | 'invalid_document'
  | 'response_too_large'
  | 'timeout'

export class ArxivError extends Error {
  constructor(
    public readonly code: ArxivErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'ArxivError'
  }
}

export interface ArxivReference {
  id: string
  version?: number
  abstractUrl: string
}

const paperPath =
  /^\/(abs|html|pdf)\/((?:\d{2}(?:0[1-9]|1[0-2])\.\d{4,5}|[a-z][a-z.-]*\/\d{2}(?:0[1-9]|1[0-2])\d{3}))(?:v([1-9]\d{0,5}))?(\.pdf)?\/?$/i

export function parseArxivUrl(input: string): ArxivReference {
  const url = URL.canParse(input) ? new URL(input) : undefined
  const match = url && paperPath.exec(url.pathname)

  if (!url || !/^https:\/\/(?:www\.)?arxiv\.org\//i.test(input) || !match || (match[4] && match[1] !== 'pdf')) {
    throw new ArxivError('invalid_url', 'Expected an HTTPS arXiv abstract, PDF, or HTML paper URL.')
  }

  const id = match[2]
  const version = match[3] ? Number(match[3]) : undefined
  const abstractUrl = 'https://arxiv.org/abs/' + id + (version ? 'v' + version : '')

  return { id, version, abstractUrl }
}
