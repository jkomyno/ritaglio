# `ritaglio/arxiv`

`extractArxiv(url, options)` reads an arXiv paper from its HTML rendering, or its abstract when arXiv offers only PDF.

Check `format` for `'html'` or `'abstract'`. Results include `id` without a version suffix, `version`, `abstractUrl`, `pdfUrl`, `authors`, and `abstract`. HTML results also include `htmlUrl`. Each entry in `formulas` has `mathml`, `tex`, `markdownTex`, `display`, `sourceUrl`, and `section` when available. Abstract results have an empty formula list.

- Abstract, HTML, and PDF URLs read the same paper. An explicit version stays pinned. A URL without one reads the latest version.
- `citationUrl` is the versioned `abstractUrl`. `canonicalUrl` is the unversioned abstract page.
- `classify(url)` returns the `id`, the `version` when the URL has one, and the `abstractUrl` without a request.
- A formula's `sourceUrl` points to the equation. To render one equation, pass `formula.markdownTex` to KaTeX with `displayMode: formula.display`.
- `markdown` keeps TeX between `$` delimiters. Render it with a math-aware Markdown renderer.
