# `ritaglio/hackernews`

`extractHackerNews(url, options)` reads a public Hacker News story or comment and its replies from Algolia. Pass an HTTP or HTTPS `news.ycombinator.com/item?id={id}` permalink with a decimal ID. The `www.` prefix and fragments are accepted. Both `canonicalUrl` and `citationUrl` use the HTTPS permalink without the fragment.

Fields beyond the shared ones are `id`, `kind` (`'story'` or `'comment'`; jobs and polls are stories), `author`, `points` when available, `publishedAt` (ISO 8601), `destinationUrl` for a story's outbound link, `commentCount`, and `comments`. Each reply has `id`, `author`, `publishedAt`, `depth`, body `markdown`, and `children`. Top-level replies have depth zero.

- Set `maxComments` to cap replies. The default is 50 and zero keeps only the item body. Pass it as `{ hackernews: { maxComments } }` to `extract` or as `{ maxComments }` to `extractHackerNews`.
- Ritaglio selects replies breadth-first in Algolia's order and indents each under its parent. Read `commentCount` for the total before trimming. `markdown` includes a trim note when the cap applies.
- `markdown` includes the title, the item body, and the retained replies with timestamp links. Ritaglio converts paragraphs, emphasis, code, and safe links, and escapes other HTML as text.
- Algolia requires no credentials. Missing, dead, and deleted items throw `unavailable`. Malformed responses and poll options throw `invalidDocument`. Provider 5xx errors throw `upstreamFailure`. HTTP 403 and 429 throw `accessDenied` and `rateLimited`.
