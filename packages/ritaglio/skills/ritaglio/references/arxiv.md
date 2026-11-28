# `ritaglio/arxiv`

`extractArxiv(url, options)` reads an arXiv paper from its HTML rendering, or its abstract when arXiv offers only PDF.

Fields: `format` (`'html'` or `'abstract'`; check it first), `id`, `version`, `title`, `authors`, `abstract`, `abstractUrl`, `pdfUrl`, `htmlUrl` (HTML only), `markdown`, `formulas` (`mathml`, `tex`, `markdownTex`, `display`, `sourceUrl`), and `links`.

Options: `fetch`, `signal`, `timeoutMs`.

- Abstract, HTML, and PDF URLs resolve to the same paper. An explicit version stays pinned.
- Cite `abstractUrl`, which is versioned. A formula's `sourceUrl` points to the equation.
- To render one equation, pass `formula.markdownTex` to KaTeX with `displayMode: formula.display`.
- `parseArxivUrl(url)` validates a URL and returns its ID, version, and abstract URL without a request.
