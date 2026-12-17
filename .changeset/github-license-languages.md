---
'ritaglio': minor
---

`ritaglio/github`: `extractGitHub` returns the repository's `licenseId`, its `licenses` files, and its `languages`. It still makes three API requests for most repositories, because it now reads files from `raw.githubusercontent.com`, which does not count against GitHub's API rate limit. An injected `fetch` that allows hosts by name must allow that one. The new `licenses: false` and `languages: false` settings skip those reads, and `extract` accepts them under `github`.

Ritaglio converts a Markdown README itself instead of reading GitHub's HTML. Image URLs are the ones the author wrote, not GitHub's expiring copies, and emoji shortcodes such as `:rocket:` stay as written.
