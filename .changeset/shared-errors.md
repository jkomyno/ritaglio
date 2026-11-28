---
'ritaglio': minor
---

Add `ritaglio/errors` with `RitaglioError`, `isRitaglioError`, and the shared `EXTRACTION_ERROR_CODES`. Every source throws a `RitaglioError` subclass that carries one shared code vocabulary, the upstream HTTP `status`, and the `moduleName` of its subpath, and each subpath exports its closed code list. `XToMarkdownError` becomes `XError`. All sources send a Ritaglio `User-Agent`, release unread response bodies, reject an oversized `Content-Length` before reading, and default to a 20-second deadline for the whole extraction.
