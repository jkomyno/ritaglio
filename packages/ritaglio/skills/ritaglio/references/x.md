# `ritaglio/x`

`extractX(url, options)` reads a public X post, X article, or same-author thread through FxEmbed. No X account or key is needed.

Fields: `markdown` (every post in order, each with its source link), `posts` (one entry per post: `kind`, `canonicalUrl`, `author`, `publishedAt`, `blocks`, `media`, optional `quote`, `warnings`), and `thread` (`'returned'`, `'unavailable'`, or `'not_requested'`).

Options: `mode` (`'thread'` by default, or `'post'`), `fetch`, `signal`, `timeoutMs`.

- For a thread, pass the root post's URL. Ritaglio follows replies by the same author ID.
- For an X article, pass the URL of the post that published it.
- FxEmbed can return a partial thread and offers no completeness marker.
- A deleted or protected post throws `unavailable`, including HTTP 401 and 403. A post with nothing to render throws `unsupported_content`.
- `parseXPostUrl(url)` validates a URL and returns its post ID and canonical URL without a request.
