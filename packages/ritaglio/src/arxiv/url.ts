import type { UrlReferenceOf } from '../internal/reference'

const paperPath =
  /^\/(abs|html|pdf)\/((?:\d{2}(?:0[1-9]|1[0-2])\.\d{4,5}|[a-z][a-z.-]*\/\d{2}(?:0[1-9]|1[0-2])\d{3}))(?:v([1-9]\d{0,5}))?(\.pdf)?\/?$/i

/** Matches an HTTPS arXiv abstract, PDF, or HTML paper URL. Never throws. */
export function matchArxivUrl(input: string): UrlReferenceOf<'arxiv'> | undefined {
  const url = URL.canParse(input) ? new URL(input) : undefined
  const match = url && paperPath.exec(url.pathname)

  if (!url || !/^https:\/\/(?:www\.)?arxiv\.org\//i.test(input) || !match || (match[4] && match[1] !== 'pdf')) {
    return undefined
  }

  const id = match[2]
  const paper = match[3] ? id + 'v' + match[3] : id
  const reference: UrlReferenceOf<'arxiv'> = {
    source: 'arxiv',
    key: 'arxiv:' + paper,
    id,
    abstractUrl: 'https://arxiv.org/abs/' + paper,
  }

  if (match[3]) {
    reference.version = Number(match[3])
  }

  return reference
}
