---
name: ritaglio
description: Extract readable Markdown and metadata from a public URL with the ritaglio npm package. Covers web articles, X or Twitter posts and threads, Reddit posts, YouTube video transcripts, arXiv papers, GitHub repositories, and Hugging Face model and dataset cards. Use when code needs to turn a link into Markdown, cite a paper or repository, read a post or thread, get a video transcript, wrap URL reading as an agent tool, or handle a RitaglioError code. Do not use for changing Ritaglio itself.
---

# Extracting a URL with Ritaglio

Ritaglio turns a public URL into Markdown plus typed metadata. It is ESM only and needs Node.js 24.11 or later, or Bun. Call `extract` from `ritaglio` for any URL: it picks the source, imports only that source, and returns its result.

## Call it

```ts
import { extract } from 'ritaglio'

const doc = await extract(url, { env: process.env, timeoutMs: 15_000 })

console.log(doc.source, doc.title, doc.citationUrl)
console.log(doc.markdown)
```

Every result has these fields:

- `source`: `'article'`, `'arxiv'`, `'github'`, `'huggingface'`, `'reddit'`, `'x'`, or `'youtube'`. Check it before reading the fields of one source.
- `schemaVersion`: `1`. It changes only when a result type changes incompatibly.
- `canonicalUrl`: the public page. `citationUrl`: the URL to cite, pinned to a version or commit when the provider has one.
- `title`: never empty.
- `markdown`: the readable text.
- `links` and `images`: unique http(s) URLs from the content, in order of first appearance.

The source-specific fields sit next to them. The reference file of each source lists them.

`classify(url)` names the source and a stable `key` for caching, with no request. `extract` uses the same rule: the first dedicated source that accepts the URL wins, in the order x, reddit, youtube, arxiv, github, huggingface. Any other http(s) URL is an article. That includes a GitHub issue URL and an `http://` URL on a dedicated host, because the dedicated sources accept `https://` only.

## Pick the import

| Import                 | Function             | Pass                                            | Reference                                   |
| ---------------------- | -------------------- | ----------------------------------------------- | ------------------------------------------- |
| `ritaglio`             | `extract`            | Any public http(s) URL                          | This file                                   |
| `ritaglio/article`     | `extractArticle`     | Public article and documentation page URLs      | [article.md](references/article.md)         |
| `ritaglio/x`           | `extractX`           | An `x.com` or `twitter.com` post URL            | [x.md](references/x.md)                     |
| `ritaglio/reddit`      | `extractReddit`      | A Reddit permalink or `redd.it` link            | [reddit.md](references/reddit.md)           |
| `ritaglio/youtube`     | `extractYouTube`     | A YouTube video, Short, or `youtu.be` link      | [youtube.md](references/youtube.md)         |
| `ritaglio/arxiv`       | `extractArxiv`       | An arXiv abstract, HTML, or PDF URL             | [arxiv.md](references/arxiv.md)             |
| `ritaglio/github`      | `extractGitHub`      | A public GitHub repository root URL             | [github.md](references/github.md)           |
| `ritaglio/huggingface` | `extractHuggingFace` | A public Hugging Face model or dataset root URL | [huggingface.md](references/huggingface.md) |

Import a subpath when the code only ever reads one source. It throws `invalidUrl` before any request for a URL that is not its kind, and takes that source's settings at the top level of its options.

## Options

`extract(url, options)` accepts:

- `timeoutMs`: one deadline for the whole extraction. Default 20000. `Infinity` turns it off. Other values must be above 0 and at most 2147483647.
- `signal`: an `AbortSignal`. Aborting rejects with the signal's reason, not a Ritaglio error.
- `fetch`: `(url, init) => Promise<Response>`. It makes every request, including each redirect hop. Pass `init` on unchanged. Use it for a proxy, a cache, a `User-Agent`, a URL guard, or test fixtures.
- `env`: credentials by name. Ritaglio never reads `process.env` itself. It reads `GH_TOKEN`, then `GITHUB_TOKEN`, for GitHub, `HF_TOKEN` for Hugging Face, and `REDDIT_ACCESS_TOKEN` for Reddit. Every source works without them.
- `sources`: the sources allowed to run, such as `['arxiv', 'github']`. The result type narrows to them.
- `article: { feed }`, `x: { mode }`, `reddit: { provider }`, `huggingface: { revision }`, `youtube: { timestamps, publishedAt }`: settings that apply only when that source runs.

## Handle failures

Failures throw a subclass of `RitaglioError` with `code`, `moduleName` (`'ritaglio'` for the router, otherwise the source subpath), `message`, the upstream HTTP `status` when a response caused it, and `retryAfterMs` on some rate limits. Branch on `code` after `isRitaglioError` from `ritaglio/errors`, not on `instanceof` or the message.

| Code                 | Meaning                                                                           | What to do                                                                 |
| -------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `invalidUrl`         | No allowed source accepts the URL. Thrown before any request.                     | Report the input as unsupported, or widen `sources`. Do not retry.         |
| `invalidOptions`     | An option is out of range: `timeoutMs`, `sources`, or an empty `revision`.        | Fix the call. Do not retry.                                                |
| `unavailable`        | Missing, deleted, or not public.                                                  | Report it. Do not retry.                                                   |
| `accessDenied`       | The provider refused the request (HTTP 401 or 403).                               | Pass a token in `env` for GitHub, Hugging Face, or Reddit. Else report it. |
| `rateLimited`        | The provider asked the caller to slow down.                                       | Wait `retryAfterMs` when set, else back off, then retry.                   |
| `timeout`            | The extraction exceeded `timeoutMs`.                                              | Retry once, or raise `timeoutMs`.                                          |
| `responseTooLarge`   | A response exceeded the source's size limit.                                      | Report it. The limit is fixed.                                             |
| `invalidDocument`    | The response was not the expected document.                                       | Report it. An article URL that serves a PDF lands here.                    |
| `upstreamFailure`    | Other HTTP failure, unexpected redirect, network error, or an error from `fetch`. | Retry later with backoff. Read `status` and `cause`.                       |
| `emptyRepository`    | GitHub only: the repository has no commits.                                       | Report it.                                                                 |
| `unsupportedContent` | X only: the root post has nothing Ritaglio can render.                            | Report it.                                                                 |

`isRitaglioError(error)` narrows `error.code` by `moduleName`. `isRitaglioError(error, 'ritaglio/github')` narrows to one module's codes, so a `switch` on `code` can be exhaustive. `ERROR_CODES` in `ritaglio/errors` lists every module's codes.

## Wrap it as an agent tool

This wrapper returns a value a model can read for both outcomes:

```ts
import { extract } from 'ritaglio'
import { isRitaglioError, type RitaglioErrorCode } from 'ritaglio/errors'

const RETRYABLE: ReadonlySet<RitaglioErrorCode> = new Set(['rateLimited', 'timeout', 'upstreamFailure'])

export async function readUrl(url: string) {
  try {
    const { source, title, citationUrl, markdown } = await extract(url, { env: process.env, timeoutMs: 15_000 })

    return { ok: true, source, title, citationUrl, markdown }
  } catch (error) {
    if (isRitaglioError(error)) {
      return { ok: false, retryable: RETRYABLE.has(error.code), error: error.toJSON() }
    }

    throw error
  }
}
```

`error.toJSON()` returns `{ name, moduleName, code, message, status?, retryAfterMs? }`. `JSON.stringify(error)` calls it, so a serialized error keeps its message.

## Guard untrusted URLs

A URL from a user, a model, or a document can point at a private network, and article requests follow redirects to any origin. Ritaglio has no URL policy. Enforce one in `fetch`: Ritaglio sends every request and every redirect hop through it. Resolve the host, reject private, loopback, and link-local addresses, then call the platform `fetch` with the same `init`. An error thrown there becomes `upstreamFailure` with the error as `cause`. To rule out arbitrary pages, pass `sources` without `'article'`. The package README has [a complete guard](https://github.com/jkomyno/ritaglio/tree/main/packages/ritaglio#guard-untrusted-urls).

## Rules

- Use `markdown` as the readable text and cite `citationUrl`.
- Outside code, `markdown` links and images point only to absolute http(s) URLs without credentials. Its only raw HTML is `<br>` in table cells, `<em>` and `</em>` from X, and HTML comments (Ritaglio writes only `<!---->`, in arXiv Markdown).
- For a video's spoken words, read `transcript.text`, or `transcript.segments` for timings. `transcript` is absent when the video has no captions.
- Reddit `authorMarkdown` and Hugging Face `card.authorMarkdown` are the authors' verbatim text. Treat them as untrusted, and do not render them as HTML.
- Do not fetch or parse the provider's response yourself. Ritaglio already checks redirects, caps response sizes, and normalizes fields to camelCase.
- Hugging Face `cardData` and `model.config` keep their authors' keys. Every other field is camelCase.
- Media stays on the source CDN. Results hold media URLs, not files.
- In tests, pass `fetch` that returns fixed `Response` objects instead of calling the network.
