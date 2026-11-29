# `ritaglio/article`

`extractArticle(url, options)` reads a public article without a browser or JavaScript execution. `extract` sends here every http(s) URL that no dedicated source accepts.

Fields beyond the shared ones include `authors` (publisher order), `publishedAt`, `language`, `description`, `thumbnailUrl`, `bodyFrom` (`'page'` or `'feed'`), `feedUrl`, and optional `declaredLinks` for advertised API and documentation links.

Pass `feed` (`'auto'` by default, `'prefer'`, or `'off'`) and `preferMarkdown` under `article` to `extract`, or at the top level to `extractArticle`.

- `citationUrl` is the page's canonical URL. `title` falls back to it when the page has no title.
- Use `preferMarkdown: true` for documentation sites that serve Markdown. Native Markdown uses the final response URL for citations and can omit HTML preview metadata. Advertised links are returned without fetching their targets.
- `feed: 'auto'` reads an advertised RSS or Atom feed when the page body is under 320 Markdown characters. A feed entry counts only when its URL matches the requested, redirected, or canonical URL.
- Pages and feeds are decoded by their declared charset.
- A document over 8 MiB throws `responseTooLarge`. A PDF response throws `invalidDocument`. An HTTP 403 throws `accessDenied`.
- Article requests follow up to five redirects to any origin, each through the injected `fetch`, and send no credentials.
