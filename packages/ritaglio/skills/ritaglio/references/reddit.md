# `ritaglio/reddit`

`extractReddit(url, options)` reads one public Reddit submission.

Fields beyond the shared ones: `postType` (`'self'` or `'link'`), `destinationUrl` (link posts only), `provider` (`'arcticShift'` or `'reddit'`, the service that answered), `id`, `subreddit`, `author`, `description`, `thumbnailUrl`, `publishedAt`, and `authorMarkdown` (the body as written; untrusted).

Setting: `provider`. Pass it as `{ reddit: { provider } }` to `extract`. Credentials: `env.REDDIT_ACCESS_TOKEN`.

| You pass                  | Ritaglio reads from                                                         |
| ------------------------- | --------------------------------------------------------------------------- |
| Only the URL              | The free Arctic Shift archive, without credentials.                         |
| `env.REDDIT_ACCESS_TOKEN` | Reddit's API with that token.                                               |
| `provider: 'arcticShift'` | Arctic Shift, even when `env` holds a token.                                |
| `provider: 'reddit'`      | Reddit's API. Without a token, Ritaglio uses Reddit's public JSON endpoint. |

- `markdown` holds the title, the body with raw HTML escaped and unsafe links dropped, and a link to a link post's destination. `citationUrl` is the permalink.
- Archive snapshots can lag edits and removals. Removed, deleted, and later-deleted archived posts throw `unavailable`.
