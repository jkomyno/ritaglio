export function webUrl(raw: unknown, base?: string): string | undefined {
  if (typeof raw !== 'string' || !raw.trim() || !URL.canParse(raw, base)) {
    return undefined
  }

  const url = new URL(raw, base)

  return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : undefined
}
