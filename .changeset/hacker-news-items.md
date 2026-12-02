---
'ritaglio': minor
---

Add Hacker News story and comment extraction through `ritaglio` and `ritaglio/hackernews`, with nested replies, a configurable comment limit, and canonical citations. Hacker News item permalinks now route to `hackernews` instead of `article`, and an item URL without a numeric ID throws `invalidUrl`. Pass `sources: ['article']` to keep reading them as articles.
