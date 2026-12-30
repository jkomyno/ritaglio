---
'ritaglio': minor
---

`ritaglio/article` reads a URL that answers with a PDF. The result has `bodyFrom: 'pdf'`, the text of each page after a `<!-- page 3 -->` comment, and `pageCount` and `pagesRead`. Its `title`, `authors`, and `publishedAt` come from the PDF's own metadata, and a PDF without a title is named after its file. Such a URL used to throw `invalidDocument` with `contentType: 'application/pdf'`. Pass `pdf: false` to keep that.

A PDF no longer has a page limit, for arXiv too, where Ritaglio used to read the first 500 pages. It reads one page at a time and stops half a second before the deadline, so a very long PDF returns its first pages with `pagesRead` below `pageCount` instead of throwing `timeout`. An arXiv result with `format: 'pdf'` has `pagesRead` too.
