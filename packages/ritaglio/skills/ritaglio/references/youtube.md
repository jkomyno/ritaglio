# `ritaglio/youtube`

`extractYouTube(url, options)` reads one public YouTube video: its title, description, and transcript in the language it is spoken in. It needs no API key and no account.

Fields beyond the shared ones: `id` (the 11-character video ID; case matters), `author` (the channel's name), `channelId`, `description` (plain text, as written), `durationSeconds`, `publishedAt`, `thumbnailUrl`, `keywords`, and `transcript`.

`transcript` is absent when the video has no captions. Otherwise it has:

- `language`: the caption track's BCP 47 code, such as `en` or `pt-BR`.
- `generated`: `true` for YouTube's automatic speech recognition, `false` for the uploader's captions.
- `segments`: `{ startMs, durationMs, text }` per cue, in order.
- `text`: the segments joined by spaces.

Accepted URLs: `youtube.com/watch?v=`, `/shorts/`, `/live/`, and `/embed/` on `www.`, `m.`, and `music.`; `youtu.be/{id}`; `youtube-nocookie.com/embed/{id}`. Channel, playlist, and `http://` URLs are not videos: `extract` reads them as articles.

Setting: `timestamps`. Pass it as `{ youtube: { timestamps } }` to `extract`. `true`, the default, starts each transcript paragraph in `markdown` with a timestamp link into the video. `false` writes plain paragraphs, which read better and cost fewer tokens. `transcript.segments` keeps the timings either way.

Setting: `publishedAt`. `true`, the default, reads the publish date with a second player request. `false` skips it: two requests per video instead of three, and no `publishedAt`. Turn it off when reading many videos.

- `markdown` holds the title, the description with its URLs as links, and a `## Transcript` section. `citationUrl` is the `watch` page.
- The language is the audio track YouTube marks as original, else the automatic captions' language. The uploader's captions in it win over automatic ones. Without either signal, the default caption track stands in, and it can be a translation.
- A missing video throws `unavailable`. A private or age-restricted video, or YouTube's bot check, throws `accessDenied`: report it, because no token helps.
- `publishedAt` comes from a second request, and is absent when that request fails.
- YouTube limits requests per IP address. `rateLimited` means wait `retryAfterMs` when set, else back off. An `accessDenied` bot check after many reads lasts a while: stop, and cache results by `classify(url).key` so a video is read once.
