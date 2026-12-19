# `ritaglio/x`

`extractX(url, options)` reads a public X post, X article, or same-author thread through FxEmbed. No X account or key is needed.

`posts` always starts with the root post. Each entry includes `id`, `postType`, `canonicalUrl`, `author`, `publishedAt` (ISO 8601 UTC), `blocks`, `media`, and `warnings`. Articles include `title`, and quoting posts may include `quote`. The result also includes `skippedPostIds` and `thread` (`'returned'`, `'unavailable'`, or `'notRequested'`).

Settings: `mode` (`'thread'` by default, or `'post'`) and `transcripts` (`true` by default). Pass them as `{ x: { mode, transcripts } }` to `extract`.

- `title` is the X article title, or `{name} on X: "{text}"` with the start of the root post. `citationUrl` is the root post's URL.
- For a thread, pass the root post's URL. Ritaglio follows replies by the same author ID.
- For an X article, pass the URL of the post that published it.
- Ritaglio puts the IDs of same-author replies it cannot render in `skippedPostIds`.
- FxEmbed can return a partial thread and offers no completeness marker.
- A deleted or protected post throws `unavailable`, including HTTP 401 and 403. A root post with nothing to render throws `unsupportedContent`.
- Lines of a post that start with a bullet (`-`, `*`, `+`, `•`) or count up from 1 are list items in `blocks` and `markdown`.
- Mentions, hashtags, and cashtags that X links are links in `markdown` and `links`, to `https://x.com/handle`, the hashtag page, or X's cashtag search.
- `classify(url)` returns the post `id` and, when the URL has one, the `handle`, without a request.

Ritaglio reads the published WebVTT captions of videos attached to posts or quoted posts by default. A video's spoken words are in `posts[].media[].transcript`, or `posts[].quote.media[].transcript` for a quoted post, apart from the post's own text in `blocks`. Each `transcript` has `text`, `segments` (`startMs`, `durationMs`, `text`), `language` when supplied, and `generated`. It is absent when the video has no captions. In `markdown`, a transcript is one blockquote under its video link: a `**Video transcript**` label, with `(auto-generated)` for X's automatic tracks, then paragraphs that each start with a bold timestamp. Set `transcripts: false` to skip the caption requests, so an extraction makes one request. A failed caption read adds `transcriptUnavailable` to the post's `warnings`.

Use `listXPosts('@handle', { query: 'keyword', limit: 10 })` when you have a public account handle. It reads recent posts from the account's Teapawt RSS feed without a key. Omit `query` to list posts without filtering, or omit `limit` to get all matches in the feed. Each row includes plain `text`, `id`, `canonicalUrl`, `authorHandle`, and `publishedAt` when available. Pass `canonicalUrl` to `extractX` for quotes, media, or richer content.
