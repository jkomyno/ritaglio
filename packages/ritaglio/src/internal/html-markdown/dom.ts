import type { DomUtils } from 'htmlparser2'

export type Element = NonNullable<ReturnType<typeof DomUtils.findOne>>
export type Child = Element['children'][number]

const excluded = new Set([
  'nav',
  'footer',
  'script',
  'style',
  'template',
  'noscript',
  'button',
  'form',
  'dialog',
  'iframe',
  'head',
])
const clutter =
  /(?:^|\s)(?:ad-slot|advertisement|cookie-banner|toc|sidebar|quicklinks|related-posts|share-buttons|social-share|image-modal|blog-labels|sr-only|visually-hidden|code-toolbar-buttons|linenos?|linenodiv)(?:$|\s)/i

export function omit(node: Element): boolean {
  const a = node.attribs

  return (
    excluded.has(node.name) ||
    a.hidden !== undefined ||
    a['aria-hidden'] === 'true' ||
    /^(navigation|banner|contentinfo|dialog|complementary)$/.test(a.role ?? '') ||
    /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:!important\s*)?(?:;|$)/i.test(a.style ?? '') ||
    clutter.test((a.class ?? '') + ' ' + (a.id ?? ''))
  )
}
