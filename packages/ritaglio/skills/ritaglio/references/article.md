# `ritaglio/article`

`extractArticle(url, options)` reads a public article without running page JavaScript. `extract` uses it for HTTP and HTTPS URLs that no dedicated source accepts.

Fields beyond the shared ones include `authors` (publisher order), `publishedAt`, `language`, `description`, `thumbnailUrl`, `bodyFrom` (`'page'`, `'feed'`, `'declared'`, or `'pdf'`), `feedUrl`, optional `declaredLinks` for advertised API and documentation links, and optional `job` with the facts of a `JobPosting` the page declares. See [job.md](job.md).

Pass `feed` (`'auto'` by default, `'prefer'`, or `'off'`), `preferMarkdown`, and `pdf` under `article` to `extract`, or at the top level to `extractArticle`.

- `citationUrl` is the page's canonical URL. `title` falls back to it when the page has no title.
- Use `preferMarkdown: true` for documentation sites that serve Markdown. Ritaglio cites the final response URL for Markdown and may omit authors and thumbnails. It returns `declaredLinks` without fetching their targets.
- `feed: 'auto'` reads an advertised RSS or Atom feed when the page body is under 320 Markdown characters. A feed entry counts only when its URL matches the requested, redirected, or canonical URL.
- A schema.org `JobPosting` in the page's JSON-LD replaces the page body when it is at least half as long, as on Ashby and Vercel job pages, and a description of at least 200 words replaces a body under 320 Markdown characters, as on Gem. `bodyFrom` is then `'declared'`. A `JobPosting`'s hiring organization is the author when the page names none.
- Ritaglio decodes pages and feeds using their declared charset.
- A URL that answers with a PDF is read as the text of its pages, and `bodyFrom` is `'pdf'`. `markdown` holds each page after a `<!-- page 3 -->` comment, so cite the page number. `title`, `authors`, and `publishedAt` come from the PDF's own metadata, and a PDF without a title is named after its file. PDF text does not preserve formulas or tables.
- A PDF has no page limit. Compare `pagesRead` with `pageCount`: when it is lower, the deadline came before the last page, so say that the text is incomplete or call again with a higher `timeoutMs`.
- `pdf: false` leaves PDFs alone: the call throws `invalidDocument` with `contentType: 'application/pdf'` and downloads nothing. A PDF without text, such as a scan, throws the same error.
- A page over 8 MiB or a PDF over 32 MiB throws `responseTooLarge`. An HTTP 403 throws `accessDenied`.
- When a refused page (HTTP 401, 402, or 403) declares Open Graph or Twitter card tags, or a page has no readable body, the `ArticleError` has `page` with `title`, `description`, and `thumbnailUrl`. Use it to label the link. It is not the article, so do not summarize or quote from it.
- Article requests follow up to five redirects to any origin, each through the injected `fetch`, and send no credentials.
