---
'ritaglio': minor
---

`extractArxiv` now reads the PDF of a paper that has no HTML rendering, and returns the abstract alone only when the PDF cannot be read either. Before, such a paper returned its abstract. A PDF result has `format: 'pdf'`, a `pageCount`, and the text of each page after a `<!-- page N -->` comment.

The new `formats` option lists the formats to try, in order. `formats: ['pdf']` reads the PDF even when arXiv has HTML, and `formats: ['html', 'abstract']` keeps the earlier behavior, with one difference: an HTML rendering that cannot be read now falls back to the abstract. `extract` accepts the option under `arxiv`. Every result lists the formats it tried first in `skipped`.

The PDF is read with `unpdf`, a new dependency that is imported only when a PDF is read.
