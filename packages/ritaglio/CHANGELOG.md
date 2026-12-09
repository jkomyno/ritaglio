# ritaglio

## 0.3.0

### Minor Changes

- 0bd1c08: Add Hacker News story and comment extraction through `ritaglio` and `ritaglio/hackernews`, with nested replies, a configurable comment limit, and canonical citations. Hacker News item permalinks now route to `hackernews` instead of `article`, and an item URL without a numeric ID throws `invalidUrl`. Pass `sources: ['article']` to keep reading them as articles.
- abaa0c9: Read published X video captions with `extractX(url, { transcripts: true })`. The Markdown includes the post text and captions, and each captioned video includes a transcript with timed cues.

## 0.2.0

### Minor Changes

- 13bbb8b: Decode or transform extracted documents with a caller-provided Standard Schema v1 schema through `ritaglio/schema`.
- 13bbb8b: Extract public GitHub issues, pull requests, and individual comment permalinks as typed Markdown documents.
- ee8ca37: Let callers request native Markdown on article URLs and expose publisher-declared documentation and API links.
- 8646363: ritaglio/discovery: grow a literature collection from seed papers and topic searches under explicit budgets. Order topic searches and incoming citations with `sort: 'newest'`, or opt into `sort: 'balanced'` to mix newest-first and default-order pages within each list's share. Rank candidates with `rankLiterature` and follow their citations offline with `literatureNeighbors`.
- 50b74ec: ritaglio/x: list recent public posts by account with `listXPosts`, optional text filtering, and canonical URLs for extraction.
