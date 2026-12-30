# ritaglio

## 0.9.0

### Minor Changes

- c7fb588: `ritaglio/article` reads a URL that answers with a PDF. The result has `bodyFrom: 'pdf'`, the text of each page after a `<!-- page 3 -->` comment, and `pageCount` and `pagesRead`. Its `title`, `authors`, and `publishedAt` come from the PDF's own metadata, and a PDF without a title is named after its file. Such a URL used to throw `invalidDocument` with `contentType: 'application/pdf'`. Pass `pdf: false` to keep that.

  A PDF no longer has a page limit, for arXiv too, where Ritaglio used to read the first 500 pages. It reads one page at a time and stops half a second before the deadline, so a very long PDF returns its first pages with `pagesRead` below `pageCount` instead of throwing `timeout`. An arXiv result with `format: 'pdf'` has `pagesRead` too.

## 0.8.1

### Patch Changes

- 2de0747: `ritaglio/job` fills more of a posting's facts. Gem and Greenhouse postings get `companyLogoUrl` from the page's preview image. A posting whose board states no pay takes `salary` from a line of its text about pay, such as "Base salary range: $160,000 - $250,000 USD", and one whose board states no workplace takes `workplace` from a place such as "Remote - EMEA". The `Posted` and `Closes` lines of `markdown` show the date alone.

## 0.8.0

### Minor Changes

- 6b918da: New `ritaglio/job` subpath. `extractJob(url)` reads a job posting as Markdown, with `company`, `companyLogoUrl`, `locations`, `workplace`, `employment`, `department`, `salary`, `publishedAt`, `validThrough`, and `applyUrl` as fields. It reads Greenhouse, Lever, Recruitee, SmartRecruiters, and Workable through their public APIs, and Ashby, Gem, Teamtailor, Wellfound, Workday, and Y Combinator postings from their pages. Any other URL is read as a careers page that declares a schema.org `JobPosting`. `extract` and `classify` route posting URLs on those boards to the new `job` source.

  `ritaglio/article` now reads pages whose body JavaScript draws from the text they declare, and sets `bodyFrom` to the new value `'declared'` when it does. A `JobPosting` in the page's JSON-LD replaces the page body when it is at least half as long, and a description of at least 200 words replaces a body under 320 Markdown characters. Such pages used to throw `invalidDocument`. A page that declares a `JobPosting` also returns its facts under `job`, and its hiring organization as the author when the page names none. A Greenhouse posting page is read from its job description, without the job header and the application form.

  Every source now drops emphasis that covers a whole heading, so `<h2><strong>About</strong></h2>` renders as `## About`.

## 0.7.0

### Minor Changes

- 53af7db: `ritaglio/x` now reads video transcripts by default, so a post with a video returns its spoken words in `posts[].media[].transcript` without an option. Set `transcripts: false` to skip the caption requests and make a single request again. In `markdown`, a transcript is now a labelled blockquote under its video link, and each paragraph starts with a bold timestamp.
- 083fd0d: `ritaglio/x` now links the mentions, hashtags, and cashtags X links, in posts, quoted posts, and articles. In `markdown`, `@handle` links to `https://x.com/handle`, `#tag` to its hashtag page, and `$TICKER` to X's cashtag search, and `links` includes them. Text X did not mark as an entity stays plain.

### Patch Changes

- b69a444: `ritaglio/x` now renders a post's bulleted and numbered lines as list items, as `unorderedListItem` and `orderedListItem` blocks and as a Markdown list, instead of one paragraph with escaped markers. A numbered line becomes a list item only when the count starts at 1 and goes up by one.

## 0.6.2

### Patch Changes

- e80d295: X posts' `publishedAt` is now an ISO 8601 UTC timestamp, like every other source's. It used to keep FxEmbed's format, such as `Tue Jul 28 12:00:00 +0000 2026`, for posts that are not articles.

## 0.6.1

### Patch Changes

- 29c973d: arXiv papers read from HTML give cleaner Markdown. The sides of an aligned equation are one formula, and its number is a `\tag` instead of an indented code block. List items have one marker and keep their paragraphs and nested lists. Footnotes are Markdown footnotes instead of text in the middle of a sentence. A paper whose HTML only points to an attached PDF now falls back to the next format.

## 0.6.0

### Minor Changes

- 0e4eb0c: `ritaglio/github`: `extractGitHub` returns the repository's `licenseId`, its `licenses` files, and its `languages`. It still makes three API requests for most repositories, because it now reads files from `raw.githubusercontent.com`, which does not count against GitHub's API rate limit. An injected `fetch` that allows hosts by name must allow that one. The new `licenses: false` and `languages: false` settings skip those reads, and `extract` accepts them under `github`.

  Ritaglio converts a Markdown README itself instead of reading GitHub's HTML. Image URLs are the ones the author wrote, not GitHub's expiring copies, and emoji shortcodes such as `:rocket:` stay as written.

### Patch Changes

- 9572bcc: A reference image in an author's Markdown, such as `![badge][src]`, is reported in `images` instead of `links`, and a relative one resolves as an image. This affects Hugging Face cards, Reddit posts, and GitHub issues, pull requests, and READMEs.

## 0.5.0

### Minor Changes

- 29d837e: An `invalidDocument` error thrown for a response of an unsupported media type has a new `contentType` field, such as `'application/pdf'`, lowercase and without parameters. A caller that reads PDFs itself can branch on it without a second request to learn the type. `error.toJSON()` includes `contentType` when it is set.

## 0.4.0

### Minor Changes

- a0ad3e7: `ArticleError` has a new `page` field with the page's `title`, `description`, and `thumbnailUrl`. It is set when a request is refused with HTTP 401, 402, or 403 and the response still declares Open Graph or Twitter card tags, and when a page has no readable body. A caller can label a paywalled link without a second request. `error.toJSON()` includes `page` when it is set.
- 5415940: `extractArxiv` now reads the PDF of a paper that has no HTML rendering, and returns the abstract alone only when the PDF cannot be read either. Before, such a paper returned its abstract. A PDF result has `format: 'pdf'`, a `pageCount`, and the text of each page after a `<!-- page N -->` comment.

  The new `formats` option lists the formats to try, in order. `formats: ['pdf']` reads the PDF even when arXiv has HTML, and `formats: ['html', 'abstract']` keeps the earlier behavior, with one difference: an HTML rendering that cannot be read now falls back to the abstract. `extract` accepts the option under `arxiv`. Every result lists the formats it tried first in `skipped`.

  The PDF is read with `unpdf`, a new dependency that is imported only when a PDF is read.

## 0.3.0

### Minor Changes

- 131d766: The `key` that `classify` returns for an article no longer includes tracking parameters such as `utm_source`, `fbclid`, and `gclid`, so every shared spelling of one page has one key. The `url` field and the request are unchanged. A cache keyed on `key` reads an affected page once more after upgrading.
- 0bd1c08: Add Hacker News story and comment extraction through `ritaglio` and `ritaglio/hackernews`, with nested replies, a configurable comment limit, and canonical citations. Hacker News item permalinks now route to `hackernews` instead of `article`, and an item URL without a numeric ID throws `invalidUrl`. Pass `sources: ['article']` to keep reading them as articles.
- abaa0c9: Read published X video captions with `extractX(url, { transcripts: true })`. The Markdown includes the post text and captions, and each captioned video includes a transcript with timed cues.

## 0.2.0

### Minor Changes

- 13bbb8b: Decode or transform extracted documents with a caller-provided Standard Schema v1 schema through `ritaglio/schema`.
- 13bbb8b: Extract public GitHub issues, pull requests, and individual comment permalinks as typed Markdown documents.
- ee8ca37: Let callers request native Markdown on article URLs and expose publisher-declared documentation and API links.
- 8646363: ritaglio/discovery: grow a literature collection from seed papers and topic searches under explicit budgets. Order topic searches and incoming citations with `sort: 'newest'`, or opt into `sort: 'balanced'` to mix newest-first and default-order pages within each list's share. Rank candidates with `rankLiterature` and follow their citations offline with `literatureNeighbors`.
- 50b74ec: ritaglio/x: list recent public posts by account with `listXPosts`, optional text filtering, and canonical URLs for extraction.
