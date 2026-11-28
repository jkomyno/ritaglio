# `ritaglio/reddit`

`extractReddit(url, options)` reads one public Reddit submission, not its comments.

Fields: `markdown`, `title`, `author`, `subreddit`, `canonicalUrl`, `body` (the post's original Markdown), `kind` (`'self'` or `'link'`), `destinationUrl` for link posts, `description`, `thumbnailUrl`, `publishedAt`, `links`, and `source` (the provider that answered).

Options: `source`, `env`, `fetch`, `signal`, `timeoutMs`.

| You pass                       | Ritaglio reads from                                           |
| ------------------------------ | ------------------------------------------------------------- |
| Only the URL                   | The free Arctic Shift archive, without credentials.           |
| `env: { REDDIT_ACCESS_TOKEN }` | Reddit's API with that token.                                 |
| `source: 'arctic-shift'`       | Arctic Shift, even when `env` holds a token.                  |
| `source: 'reddit'`             | Reddit's API; without a token, Reddit's public JSON endpoint. |

Archive snapshots can lag edits and removals. Removed, deleted, and later-deleted archived posts throw `unavailable`.
