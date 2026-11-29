# `ritaglio/youtube`

`extractYouTube(url, options)` reads a public video's title, description, and captions. It uses captions in the spoken language when it can identify that language. It needs no API key or account.

Fields beyond the shared ones: `id` (the 11-character video ID; case matters), `author` (the channel's name), `channelId`, `description` (plain text, as written), `durationSeconds`, `publishedAt`, `thumbnailUrl`, `keywords`, and `transcript`.

`transcript` is absent when the video has no captions. Otherwise it has:

- `language`: the caption track's BCP 47 code, such as `en` or `pt-BR`.
- `generated`: `true` for YouTube's automatic speech recognition, `false` for the uploader's captions.
- `segments`: `{ startMs, durationMs, text }` per cue, in order.
- `text`: the segments joined by spaces.

Use an HTTPS URL for a video. Ritaglio accepts `/watch?v=`, `/shorts/`, `/live/`, and `/embed/` on YouTube's `www.`, `m.`, and `music.` hosts. It also accepts `youtu.be/{id}` and `youtube-nocookie.com/embed/{id}`. `extract` sends channel, playlist, and HTTP URLs to the article reader.

Setting: `timestamps`. Pass it as `{ youtube: { timestamps } }` to `extract`. `true`, the default, starts each transcript paragraph in `markdown` with a timestamp link into the video. `false` writes plain paragraphs, which read better and cost fewer tokens. `transcript.segments` keeps the timings either way.

Set `publishedAt: false` to skip the second player request. A video with captions then takes two requests instead of three and omits `publishedAt`.

- `markdown` holds the title, the description with its URLs as links, and a `## Transcript` section. `citationUrl` is the `watch` page.
- The language is the audio track YouTube marks as original, else the automatic captions' language. The uploader's captions in it win over automatic ones. Without either signal, the default caption track stands in, and it can be a translation.
- A missing video throws `unavailable`. A private or age-restricted video, or YouTube's bot check, throws `accessDenied`: report it, because no token helps.
- `publishedAt` comes from a second request, and is absent when that request fails.
- YouTube limits requests per IP address. On `rateLimited`, wait `retryAfterMs` if present or back off. Cache results by `classify(url).key` to avoid repeat reads.
