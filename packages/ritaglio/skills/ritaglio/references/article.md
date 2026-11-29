# `ritaglio/article`

`extractArticle(url, options)` reads a public article without running page JavaScript. `extract` uses it for HTTP and HTTPS URLs that no dedicated source accepts.

Fields beyond the shared ones include `authors` (publisher order), `publishedAt`, `language`, `description`, `thumbnailUrl`, `bodyFrom` (`'page'` or `'feed'`), `feedUrl`, and optional `declaredLinks` for advertised API and documentation links.

Pass `feed` (`'auto'` by default, `'prefer'`, or `'off'`) and `preferMarkdown` under `article` to `extract`, or at the top level to `extractArticle`.

- `citationUrl` is the page's canonical URL. `title` falls back to it when the page has no title.
- Use `preferMarkdown: true` for documentation sites that serve Markdown. Ritaglio cites the final response URL for Markdown and may omit authors and thumbnails. It returns `declaredLinks` without fetching their targets.
- `feed: 'auto'` reads an advertised RSS or Atom feed when the page body is under 320 Markdown characters. A feed entry counts only when its URL matches the requested, redirected, or canonical URL.
- Ritaglio decodes pages and feeds using their declared charset.
- A document over 8 MiB throws `responseTooLarge`. A PDF response throws `invalidDocument`. An HTTP 403 throws `accessDenied`.
- Article requests follow up to five redirects to any origin, each through the injected `fetch`, and send no credentials.
