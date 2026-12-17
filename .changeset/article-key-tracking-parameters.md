---
'ritaglio': minor
---

The `key` that `classify` returns for an article no longer includes tracking parameters such as `utm_source`, `fbclid`, and `gclid`, so every shared spelling of one page has one key. The `url` field and the request are unchanged. A cache keyed on `key` reads an affected page once more after upgrading.
