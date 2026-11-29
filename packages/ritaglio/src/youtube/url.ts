import type { UrlReferenceOf } from '../internal/reference'

const VIDEO_ID = /^[\w-]{11}$/
const SITE = /^(?:(?:www|m|music)\.)?youtube\.com$/
const PATH = /^\/(shorts|live|embed)\/([\w-]{11})\/?$/

/**
 * Matches a YouTube video URL: `youtube.com/watch?v=`, `youtu.be`, Shorts, live, and embed links, on the `www`,
 * `m`, and `music` hosts and `youtube-nocookie.com`. Never throws.
 */
export function matchYouTubeUrl(input: string): UrlReferenceOf<'youtube'> | undefined {
  const url = URL.canParse(input) ? new URL(input) : undefined

  if (url?.protocol !== 'https:' || url.port || url.username || url.password) {
    return undefined
  }

  const { hostname, pathname } = url
  const path = PATH.exec(pathname)

  let id: string | null | undefined

  if (hostname === 'youtu.be') {
    id = /^\/([\w-]{11})\/?$/.exec(pathname)?.[1]
  } else if (SITE.test(hostname)) {
    id = /^\/watch\/?$/.test(pathname) ? url.searchParams.get('v') : path?.[2]
  } else if (/^(?:www\.)?youtube-nocookie\.com$/.test(hostname) && path?.[1] === 'embed') {
    id = path[2]
  }

  return id && VIDEO_ID.test(id) ? { source: 'youtube', key: 'youtube:' + id, id } : undefined
}

/** The watch page of a video, optionally at a moment in it. */
export function watchUrl(id: string, seconds?: number): string {
  return 'https://www.youtube.com/watch?v=' + id + (seconds === undefined ? '' : '&t=' + seconds + 's')
}
