export function webUrl(raw: unknown, base?: string): string | undefined {
  if (typeof raw !== 'string' || !raw.trim() || !URL.canParse(raw, base)) {
    return undefined
  }

  const url = new URL(raw, base)

  return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : undefined
}

// Click and campaign identifiers that ad networks and newsletters append. They never select a different page.
const TRACKING_PARAMETER =
  /^(?:utm_[a-z0-9_]+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|twclid|igshid|yclid|mc_cid|mc_eid|_hsenc|_hsmi)$/i

function isTracking(pair: string): boolean {
  const name = pair.split('=', 1)[0] ?? ''

  try {
    return TRACKING_PARAMETER.test(decodeURIComponent(name))
  } catch {
    return false
  }
}

/** The `article:` key of an absolute URL: the URL without its fragment and without tracking parameters. */
export function articleKey(href: string): string {
  const bare = href.split('#', 1)[0] ?? href
  const at = bare.indexOf('?')

  if (at === -1) {
    return 'article:' + bare
  }

  const pairs = bare.slice(at + 1).split('&')
  const kept = pairs.filter((pair) => !isTracking(pair))

  // A URL with nothing to remove keeps its exact spelling, so its key matches the one earlier releases returned.
  if (kept.length === pairs.length) {
    return 'article:' + bare
  }

  return 'article:' + bare.slice(0, at) + (kept.length > 0 ? '?' + kept.join('&') : '')
}
