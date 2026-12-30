# `ritaglio/arxiv`

`extractArxiv(url, options)` reads an arXiv paper from the first format that works: its HTML rendering, then its PDF, then its abstract.

Check `format` for `'html'`, `'pdf'`, or `'abstract'`. Results include `id` without a version suffix, `version`, `abstractUrl`, `pdfUrl`, `authors`, `abstract`, and `skipped`. HTML results also include `htmlUrl`, and PDF results include `pageCount` and `pagesRead`. Each entry in `formulas` has `mathml`, `tex`, `markdownTex`, `display`, `sourceUrl`, and `section` when available. Only HTML results have formulas.

Pass `formats` under `arxiv` to `extract`, or at the top level to `extractArxiv`. It lists the formats to try, in order. `['pdf']` reads the PDF even when HTML exists. `['html', 'abstract']` never downloads a PDF.

- Abstract, HTML, and PDF URLs read the same paper, and the URL's spelling does not choose the format. An explicit version stays pinned. A URL without one reads the latest version.
- `citationUrl` is the versioned `abstractUrl`. `canonicalUrl` is the unversioned abstract page.
- `classify(url)` returns the `id`, the `version` when the URL has one, and the `abstractUrl` without a request.
- `skipped` lists each format tried before the returned one, with a `reason` of `'missing'`, `'invalidDocument'`, or `'responseTooLarge'`. When none of `formats` can be read, the call throws `unavailable`.
- PDF Markdown holds the abstract and then each page's text after a `<!-- page 3 -->` comment. Cite the page number. PDF text does not preserve formulas, so do not quote an equation from it.
- A PDF has no page limit. When `pagesRead` is lower than `pageCount`, the deadline came before the last page, so the text is incomplete. Call again with a higher `timeoutMs` to read further.
- A formula's `sourceUrl` points to the equation. To render one equation, pass `formula.markdownTex` to KaTeX with `displayMode: formula.display`.
- `markdown` keeps TeX between `$` delimiters. Render it with a math-aware Markdown renderer.
