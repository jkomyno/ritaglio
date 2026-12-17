---
'ritaglio': minor
---

An `invalidDocument` error thrown for a response of an unsupported media type has a new `contentType` field, such as `'application/pdf'`, lowercase and without parameters. A caller that reads PDFs itself can branch on it without a second request to learn the type. `error.toJSON()` includes `contentType` when it is set.
