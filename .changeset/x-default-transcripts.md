---
'ritaglio': minor
---

`ritaglio/x` now reads video transcripts by default, so a post with a video returns its spoken words in `posts[].media[].transcript` without an option. Set `transcripts: false` to skip the caption requests and make a single request again. In `markdown`, a transcript is now a labelled blockquote under its video link, and each paragraph starts with a bold timestamp.
