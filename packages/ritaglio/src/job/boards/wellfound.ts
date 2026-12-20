import { DomUtils } from 'htmlparser2'
import { employmentOf, salaryFromText, workplaceOf } from '../../internal/job-facts'
import { page, type PageExtractor, type PostingPage, type Reader } from '../readers'

import type { Element } from '../../internal/html-markdown/dom'

const textOf = (element: Element | undefined) =>
  element ? DomUtils.textContent(element).replace(/\s+/g, ' ').trim() : ''

/** The value Wellfound shows under a label in the job's details, such as `Remote Work Policy`. */
function detail(posting: PostingPage, label: string): string | undefined {
  const heading = posting.find((element) => element.name === 'span' && textOf(element) === label)
  const value = heading && DomUtils.nextElementSibling(heading)

  return value ? textOf(value) || undefined : undefined
}

/**
 * Wellfound renders the posting on its server without a `JobPosting`. The text sits in `#job-description`, the
 * header under the title lists pay, places, and contract, and the Open Graph title names the company after "at".
 */
const wellfoundPosting: PageExtractor = (posting) => {
  const description = posting.find((element) => element.attribs.id === 'job-description')
  const heading = posting.find((element) => element.name === 'h1')

  if (!description || !heading) {
    return undefined
  }

  const title = textOf(heading)
  const header = DomUtils.nextElementSibling(heading)
  const items = header ? DomUtils.getElementsByTagName('li', header).map(textOf) : []
  const company = posting
    .meta('og:title')
    ?.slice(title.length)
    .match(/^ at (.+?)(?: •|$)/)?.[1]
  const locations = header
    ? DomUtils.findAll(
        (element) => element.name === 'a' && element.attribs.href?.startsWith('/location/'),
        [header],
      ).map(textOf)
    : []

  return {
    title,
    html: DomUtils.getOuterHTML(description.children),
    company,
    companyLogoUrl: posting.meta('og:image'),
    locations: [...new Set(locations)],
    workplace: workplaceOf(detail(posting, 'Remote Work Policy')?.split(' - ')[0]),
    employment: items.map(employmentOf).find(Boolean),
    salary: salaryFromText(items.find((item) => /^[$€£¥₹]/.test(item))),
  }
}

export const wellfound: Reader = page(wellfoundPosting)
