import { webUrl } from '../internal/url'

const MAX_LINKS = 20
const MAX_URL_LENGTH = 4096
const RELATIONS = new Set([
  'api-catalog',
  'describedby',
  'llms-txt',
  'llms-full-txt',
  'service-desc',
  'service-doc',
  'service-meta',
])

/**
 * A documentation or API link the publisher advertises, such as an `llms.txt` file or an API description. `relations`
 * holds its link relations and `type` its declared media type.
 */
export interface ArticleDeclaredLink {
  url: string
  relations: string[]
  type?: string
}

interface Declaration {
  href?: string
  rel?: string
  type?: string
}

function* headerDeclarations(header: string): Generator<Declaration> {
  // Commas inside a URI reference or quoted parameter are part of the value.
  for (const [, href, parameters = ''] of header.matchAll(/<([^<>]*)>((?:[^,"<>]|"(?:[^"\\]|\\.)*")*)/g)) {
    const values = new Map<string, string>()

    for (const [, name = '', quoted, bare = ''] of parameters.matchAll(
      /;\s*([^;\s=]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;\s]+))/g,
    )) {
      const key = name.toLowerCase()

      if (!values.has(key)) {
        values.set(key, quoted?.replace(/\\(.)/g, '$1') ?? bare)
      }
    }

    if (!values.has('anchor')) {
      yield { href, rel: values.get('rel'), type: values.get('type') }
    }
  }
}

/** HTTP links resolve against the response URL. HTML declarations honor the document base. */
export function declaredWebLinks(
  header: string | null,
  url: string,
  html: { base: string; links: readonly Declaration[] } = { base: url, links: [] },
): ArticleDeclaredLink[] {
  const links = new Map<string, ArticleDeclaredLink>()

  function add(declarations: Iterable<Declaration>, base: string) {
    for (const { href, rel, type } of declarations) {
      const relations = [
        ...new Set(
          rel
            ?.toLowerCase()
            .split(/\s+/)
            .filter((item) => RELATIONS.has(item)),
        ),
      ]
      const target = href && href.length <= MAX_URL_LENGTH && webUrl(href, base)

      if (!relations.length || !target || target.length > MAX_URL_LENGTH) {
        continue
      }

      const existing = links.get(target)

      if (existing) {
        existing.relations = [...new Set([...existing.relations, ...relations])]

        if (type) {
          existing.type ??= type
        }
      } else if (links.size < MAX_LINKS) {
        links.set(target, { url: target, relations, ...(type ? { type } : {}) })
      }
    }
  }

  add(headerDeclarations(header ?? ''), url)
  add(html.links, html.base)

  return [...links.values()]
}
