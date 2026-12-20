import { declaredDescription, page, type PageExtractor, type Reader } from '../readers'

/** Gem declares the posting as its page description, and its preview image is the company's logo. */
const gemPosting: PageExtractor = (posting) => {
  const found = declaredDescription(posting)

  return found && { ...found, companyLogoUrl: posting.meta('og:image', 'twitter:image') }
}

export const gem: Reader = page(gemPosting)
