export async function fetchSameOrigin(
  origin: string,
  path: string,
  fetcher: (url: string, init?: RequestInit) => Promise<Response>,
  init: RequestInit,
  redirectError: () => Error,
): Promise<Response> {
  let url = new URL(path, origin)

  for (let hop = 0; hop <= 3; hop++) {
    if (url.origin !== origin || url.username || url.password) {
      throw redirectError()
    }

    // eslint-disable-next-line no-await-in-loop -- Validate each destination before reusing authorization headers.
    const response = await fetcher(url.href, { ...init, redirect: 'manual' })

    if (!response.ok && response.body) {
      // eslint-disable-next-line no-await-in-loop -- Release the unread response before a redirect or error.
      await response.body.cancel()
    }

    if (![301, 302, 303, 307, 308].includes(response.status)) {
      return response
    }

    const location = response.headers.get('location')

    if (!location || !URL.canParse(location, url)) {
      throw redirectError()
    }

    url = new URL(location, url)
  }

  throw redirectError()
}
