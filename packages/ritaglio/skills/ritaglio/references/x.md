# `ritaglio/x`

`extractX(url, options)` reads a public X post, X article, or same-author thread through FxEmbed. No X account or key is needed.

Fields beyond the shared ones: `posts` (never empty, root first; each has `id`, `postType`, `canonicalUrl`, `author`, `publishedAt`, `title` for articles, `blocks`, `media`, optional `quote`, and `warnings`), `thread` (`'returned'`, `'unavailable'`, or `'notRequested'`), and `skippedPostIds`.

Setting: `mode` (`'thread'` by default, or `'post'`). Pass it as `{ x: { mode } }` to `extract`.

- `title` is the X article title, or `{name} on X: "{text}"` with the start of the root post. `citationUrl` is the root post's URL.
- For a thread, pass the root post's URL. Ritaglio follows replies by the same author ID.
- For an X article, pass the URL of the post that published it.
- A same-author reply with nothing to render is left out and listed in `skippedPostIds`.
- FxEmbed can return a partial thread and offers no completeness marker.
- A deleted or protected post throws `unavailable`, including HTTP 401 and 403. A root post with nothing to render throws `unsupportedContent`.
- `classify(url)` returns the post `id` and, when the URL has one, the `handle`, without a request.
