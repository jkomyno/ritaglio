# `ritaglio/x`

`extractX(url, options)` reads a public X post, X article, or same-author thread through FxEmbed. No X account or key is needed.

`posts` always starts with the root post. Each entry includes `id`, `postType`, `canonicalUrl`, `author`, `publishedAt` (ISO 8601 UTC), `blocks`, `media`, and `warnings`. Articles include `title`, and quoting posts may include `quote`. The result also includes `skippedPostIds` and `thread` (`'returned'`, `'unavailable'`, or `'notRequested'`).

Setting: `mode` (`'thread'` by default, or `'post'`). Pass it as `{ x: { mode } }` to `extract`.

- `title` is the X article title, or `{name} on X: "{text}"` with the start of the root post. `citationUrl` is the root post's URL.
- For a thread, pass the root post's URL. Ritaglio follows replies by the same author ID.
- For an X article, pass the URL of the post that published it.
- Ritaglio puts the IDs of same-author replies it cannot render in `skippedPostIds`.
- FxEmbed can return a partial thread and offers no completeness marker.
- A deleted or protected post throws `unavailable`, including HTTP 401 and 403. A root post with nothing to render throws `unsupportedContent`.
- `classify(url)` returns the post `id` and, when the URL has one, the `handle`, without a request.

Set `transcripts: true` to include published WebVTT captions for videos attached to posts or quoted posts. For `extract`, use `{ x: { transcripts: true } }`. Markdown includes the post text and captions. Each captioned video has a `transcript` with `text`, `segments` (`startMs`, `durationMs`, `text`), `language` when supplied, and `generated`. A failed caption read adds `transcriptUnavailable` to the post's `warnings`.

Use `listXPosts('@handle', { query: 'keyword', limit: 10 })` when you have a public account handle. It reads recent posts from the account's Teapawt RSS feed without a key. Omit `query` to list posts without filtering, or omit `limit` to get all matches in the feed. Each row includes plain `text`, `id`, `canonicalUrl`, `authorHandle`, and `publishedAt` when available. Pass `canonicalUrl` to `extractX` for quotes, media, or richer content.
