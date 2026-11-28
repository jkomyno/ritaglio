# `ritaglio/article`

`extractArticle(url, options)` reads a public HTML article without a browser or JavaScript execution. `extract` sends here every http(s) URL that no dedicated source accepts.

Fields beyond the shared ones: `authors` (publisher order; empty means none declared), `publishedAt`, `language`, `description`, `thumbnailUrl`, `bodyFrom` (`'page'` or `'feed'`), and `feedUrl`.

Setting: `feed` (`'auto'` by default, `'prefer'`, or `'off'`). Pass it as `{ article: { feed } }` to `extract`, or at the top level to `extractArticle`.

- `citationUrl` is the page's canonical URL. `title` falls back to it when the page has no title.
- `feed: 'auto'` reads an advertised RSS or Atom feed when the page body is under 320 Markdown characters. A feed entry counts only when its URL matches the requested, redirected, or canonical URL.
- Pages and feeds are decoded by their declared charset.
- A document over 8 MiB throws `responseTooLarge`. A PDF response throws `invalidDocument`. An HTTP 403 throws `accessDenied`.
- Article requests follow up to five redirects to any origin, each through the injected `fetch`, and send no credentials.
