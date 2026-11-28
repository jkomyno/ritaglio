# `ritaglio/article`

`extractArticle(url, options)` reads a public HTML article without a browser or JavaScript execution.

Fields: `markdown` (reading order, with headings, code, links, images, captions, lists, tables, and TeX when present), `title`, `canonicalUrl`, `authors` (publisher order; empty means none declared), `publishedAt`, `language`, `description`, `thumbnailUrl`, `links`, `images`, `source` (`'page'` or `'feed'`), and `feedUrl`.

Options: `feed` (`'auto'` by default, `'prefer'`, or `'off'`), `fetch`, `signal`, `timeoutMs`.

- `feed: 'auto'` tries an advertised RSS or Atom feed when the page body is under 320 Markdown characters. A feed entry counts only when its URL matches the requested, redirected, or canonical URL.
- A document over 8 MiB throws `response_too_large`. A successful PDF throws `invalid_document`. An HTTP 403 throws `access_denied`.
- Article requests follow redirects to any origin and send no credentials.
