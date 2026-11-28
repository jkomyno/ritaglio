# `ritaglio/arxiv`

`extractArxiv(url, options)` reads an arXiv paper from its HTML rendering, or its abstract when arXiv offers only PDF.

Fields beyond the shared ones: `format` (`'html'` or `'abstract'`; check it first), `id` (without version), `version`, `abstractUrl`, `pdfUrl`, `htmlUrl` (`format: 'html'` only), `authors`, `abstract`, and `formulas` (`mathml`, `tex`, `markdownTex`, `display`, `sourceUrl`, `section`; empty for `'abstract'`).

Setting: none.

- Abstract, HTML, and PDF URLs read the same paper. An explicit version stays pinned. A URL without one reads the latest version.
- `citationUrl` is the versioned `abstractUrl`. `canonicalUrl` is the unversioned abstract page.
- `classify(url)` returns the `id`, the `version` when the URL has one, and the `abstractUrl` without a request.
- A formula's `sourceUrl` points to the equation. To render one equation, pass `formula.markdownTex` to KaTeX with `displayMode: formula.display`.
- `markdown` keeps TeX between `$` delimiters. Render it with a math-aware Markdown renderer.
