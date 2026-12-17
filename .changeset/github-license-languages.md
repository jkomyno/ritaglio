---
'ritaglio': minor
---

`ritaglio/github`: `extractGitHub` returns the repository's `license` file (`spdxId`, `path`, `sourceUrl`, and `text`) and its `languages` (`name`, `bytes`, and `percentage`). Reading them takes up to two more requests, which the new `license: false` and `languages: false` settings skip. `extract` accepts the settings under `github`.
