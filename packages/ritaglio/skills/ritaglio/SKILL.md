---
name: ritaglio
description: Extract Markdown, citation URLs, and typed metadata with the ritaglio npm package. Read articles, X and Reddit posts, Hacker News threads, YouTube transcripts, arXiv papers, GitHub repositories, issues, and pull requests, Hugging Face cards, and job postings with their company, places, workplace, and pay. Use for choosing an extractor, handling a RitaglioError, or passing a result to a caller-supplied schema.
---

# Extracting a URL with Ritaglio

Use `extract` from `ritaglio` to read a public URL. The package ships ESM. Use Bun or Node.js 24.11 and later.

## Call it

```ts
import { extract } from 'ritaglio'

const doc = await extract(url, { env: process.env, timeoutMs: 15_000 })

console.log(doc.source, doc.title, doc.citationUrl)
console.log(doc.markdown)
```

Every result has these fields:

- `source`: `'article'`, `'arxiv'`, `'github'`, `'hackernews'`, `'huggingface'`, `'job'`, `'reddit'`, `'x'`, or `'youtube'`. Check it before reading the fields of one source.
- `canonicalUrl`: the public page. `citationUrl`: the URL to cite, pinned to a version or commit when the provider has one.
- `title`: never empty.
- `markdown`: the readable text.
- `links` and `images`: unique http(s) URLs from the content, in order of first appearance.

The linked source references list additional fields.

`classify(url)` returns the source and its cache key without making a request. Ritaglio checks X, Reddit, Hacker News, YouTube, arXiv, GitHub, Hugging Face, and job boards in that order. Other HTTP and HTTPS URLs go to the article reader.

## Pick the import

| Import                 | Function                                 | Pass                                                                | Reference                                                                                                  |
| ---------------------- | ---------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `ritaglio`             | `extract`                                | Any public http(s) URL                                              | This file                                                                                                  |
| `ritaglio/article`     | `extractArticle`                         | Public article and documentation page URLs                          | [article.md](references/article.md)                                                                        |
| `ritaglio/x`           | `extractX`                               | An `x.com` or `twitter.com` post URL                                | [x.md](references/x.md)                                                                                    |
| `ritaglio/reddit`      | `extractReddit`                          | A Reddit permalink or `redd.it` link                                | [reddit.md](references/reddit.md)                                                                          |
| `ritaglio/hackernews`  | `extractHackerNews`                      | A Hacker News story or comment permalink                            | [hackernews.md](references/hackernews.md)                                                                  |
| `ritaglio/youtube`     | `extractYouTube`                         | A YouTube video, Short, or `youtu.be` link                          | [youtube.md](references/youtube.md)                                                                        |
| `ritaglio/arxiv`       | `extractArxiv`                           | An arXiv abstract, HTML, or PDF URL                                 | [arxiv.md](references/arxiv.md)                                                                            |
| `ritaglio/github`      | `extractGitHub`, `extractGitHubWorkItem` | A public GitHub repository, issue, PR, or comment permalink         | [github.md](references/github.md)                                                                          |
| `ritaglio/huggingface` | `extractHuggingFace`                     | A public Hugging Face model or dataset root URL                     | [huggingface.md](references/huggingface.md)                                                                |
| `ritaglio/job`         | `extractJob`                             | A job board posting, or a careers page that declares a `JobPosting` | [job.md](references/job.md)                                                                                |
| `ritaglio/discovery`   | `discover`                               | Seed URLs and providers, with budgets                               | [Discovery](https://github.com/jkomyno/ritaglio/tree/main/packages/ritaglio#discover-literature-and-links) |

Import a source subpath to call it directly. Pass its settings at the top level of the options object. An unsupported URL throws `invalidUrl` before any request.

## Options

`extract(url, options)` accepts:

- `timeoutMs`: one deadline for the whole extraction. Default 20000. `Infinity` turns it off. Other values must be above 0 and at most 2147483647.
- `signal`: an `AbortSignal`. Aborting rejects with the signal's reason, not a Ritaglio error.
- `fetch`: `(url, init) => Promise<Response>`. It makes every request, including each redirect hop. Pass `init` on unchanged. Use it for a proxy, a cache, a `User-Agent`, a URL guard, or test fixtures.
- `env`: credentials by name. Ritaglio never reads `process.env` itself. It reads `GH_TOKEN`, then `GITHUB_TOKEN`, for GitHub, `HF_TOKEN` for Hugging Face, and `REDDIT_ACCESS_TOKEN` for Reddit. Every source works without them.
- `sources`: the sources allowed to run, such as `['arxiv', 'github']`. The result type narrows to them.
- `article: { feed, preferMarkdown, pdf }`, `x: { mode, transcripts }`, `reddit: { provider }`, `hackernews: { maxComments }`, `github: { licenses, languages }`, `huggingface: { revision }`, and `youtube: { timestamps, publishedAt }` apply when the named source runs.

## Discover related work

Use `discover` from `ritaglio/discovery` to grow a literature collection from a few seed URLs and topic terms, or to select the links a seed page mentions. It returns metadata with provenance and keeps no Markdown.

```ts
import { discover, openAlexProvider, rankLiterature } from 'ritaglio/discovery'

const run = await discover({
  seeds: ['https://arxiv.org/abs/2607.13491'],
  providers: [openAlexProvider({ query: ['"looped transformers"'], sort: 'balanced', directions: ['cited-by'] })],
  maxDepth: 1,
  maxRequests: 12,
  decide: (_, { relation }) => ({ keep: true, expand: relation === 'seed' }),
})

const readingList = rankLiterature(run, { terms: ['looped transformers'], limit: 10 })
```

The traversal is breadth-first, one hop by default. Seeds and term-search hits are depth 0. `maxDepth` counts hops, `maxNodes` (100), `maxEdges` (400), `maxRequests` (100) and `perExpansion` (25) bound retention and network attempts, and `concurrency` (4) bounds the calls in flight. Predicate `decide(candidate, provenance)` returns `{ keep, expand }`. It runs before any request, so a match with `expand: false` is kept and never fetched. A bridge node stays with `kept: false` so every edge target resolves.

Read `issues` for a provider failure and `truncated` for a cap or a partial page. The `maxDepth` boundary is not truncation. Request failures on one root do not fail the others.

Each ranked result reports the matched terms, the seeds that reached it through citations, and the search queries that found it. Use `literatureNeighbors(run, idOrUrl)` to follow observed references and citing papers in either direction without another request.

Open a selected paper with `extract`. Use the pinned `citationUrl` and a section, equation, or PDF page when recording what a paper shows. If arXiv returns `format: 'pdf'`, cite the page from its `<!-- page N -->` marker and do not quote formulas from it. If it returns `format: 'abstract'`, the paper's argument was not read, so do not attribute one to it.

- `linkProvider()` reads public GitHub READMEs and documentation through the existing source readers, and turns extraction links into matches. A discovered link is requested only after `decide` runs.
- `openAlexProvider({ query, from, to, venue, sort, directions, apiKey })` searches works and walks citations. `query` entries are separate queries, each with its own share of `perExpansion`. `sort` orders topic searches and incoming citations: `'newest'` is publication date descending, and opt-in `'balanced'` splits each list's share between a newest-first page and a default-order page, with the odd slot to newest and a share of one making only the newest request. Overlapping pages are deduped, and each extra request counts toward `maxRequests`. References keep OpenAlex's order. Date and venue filters apply to search and to incoming citations, not to references. `venue` takes an OpenAlex source ID or `NeurIPS`.
- A custom provider implements `search` or `expand` and uses `context.fetch`, `context.signal`, and `context.limit` to stay inside the run's budgets and your URL guard. For local documents, pass the public URLs they link to as extra seeds instead of sending private content.
- `discover` validates the options and seeds before any request. A seed must be an http(s) URL without credentials.

Every README option, the exact defaults, and the guarded fetch example are in [the discovery reference](https://github.com/jkomyno/ritaglio/tree/main/packages/ritaglio#discover-literature-and-links).

## Parse an extraction with a schema

Call `parseExtraction(schema, extract(url))` from `ritaglio/schema` with the caller's Standard Schema v1 schema. Ritaglio awaits the decoder and returns its output. Read `SchemaError.issues` for messages and paths.

## Handle failures

Use `isRitaglioError` from `ritaglio/errors` and branch on `moduleName` and `code`. Check `status` for an upstream HTTP failure and `retryAfterMs` for a rate limit. An abort rejects with `signal.reason`.

| Code                 | Meaning                                                                                              | What to do                                                                 |
| -------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `invalidUrl`         | No allowed source accepts the URL. Thrown before any request.                                        | Report the input as unsupported, or widen `sources`. Do not retry.         |
| `invalidOptions`     | An option is out of range: `timeoutMs`, `sources`, an invalid `maxComments`, or an empty `revision`. | Fix the call. Do not retry.                                                |
| `unavailable`        | Missing, deleted, or not public.                                                                     | Report it. Do not retry.                                                   |
| `accessDenied`       | The provider refused the request (HTTP 401 or 403).                                                  | Pass a token in `env` for GitHub, Hugging Face, or Reddit. Else report it. |
| `rateLimited`        | The provider asked the caller to slow down.                                                          | Wait `retryAfterMs` when set, else back off, then retry.                   |
| `timeout`            | The extraction exceeded `timeoutMs`.                                                                 | Retry once, or raise `timeoutMs`.                                          |
| `responseTooLarge`   | A response exceeded the source's size limit.                                                         | Report it. The limit is fixed.                                             |
| `invalidDocument`    | An unreadable provider response or a caller schema mismatch.                                         | Report the provider error or read `SchemaError.issues`.                    |
| `upstreamFailure`    | Other HTTP failure, unexpected redirect, network error, or an error from `fetch`.                    | Retry later with backoff. Read `status` and `cause`.                       |
| `emptyRepository`    | GitHub only: the repository has no commits.                                                          | Report it.                                                                 |
| `unsupportedContent` | X only: the root post has nothing Ritaglio can render.                                               | Report it.                                                                 |

`isRitaglioError(error)` narrows `error.code` by `moduleName`. `isRitaglioError(error, 'ritaglio/github')` narrows to one module's codes, so a `switch` on `code` can be exhaustive. `ERROR_CODES` in `ritaglio/errors` lists every module's codes.

## Wrap it as an agent tool

Return Markdown and a citation on success. On a Ritaglio error, return its code and whether a retry might help.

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

`error.toJSON()` returns `{ name, moduleName, code, message, status?, retryAfterMs?, contentType? }`. `JSON.stringify(error)` calls it, so a serialized error keeps its message.

## Guard untrusted URLs

Enforce your URL policy in the injected `fetch`. It sees every request and redirect hop. Resolve the host and reject private, loopback, and link-local addresses. If the request passes the check, forward it with the original `init`. Errors from your fetcher become `upstreamFailure` with the original error as `cause`. For a strict network boundary, use a proxy that checks the address at connection time. [URL guard example and limits](https://github.com/jkomyno/ritaglio/tree/main/packages/ritaglio#guard-untrusted-urls)

## Rules

- Use `markdown` as the readable text and cite `citationUrl`.
- Outside code, `markdown` links and images point only to absolute http(s) URLs without credentials. Its only raw HTML is `<br>` in table cells, `<em>` and `</em>` from X, and HTML comments (Ritaglio writes only `<!---->`, in arXiv Markdown).
- For a video's spoken words, read `transcript.text`, or `transcript.segments` for timings. A YouTube result has `transcript`, and an X result has one for each video at `posts[].media[].transcript`. `transcript` is absent when the video has no captions.
- Reddit `authorMarkdown`, Hugging Face `card.authorMarkdown`, and GitHub `licenses[].text` are the authors' verbatim text. Treat them as untrusted, and do not render them as HTML.
- Use the extracted result. Ritaglio checks redirects, caps response sizes, and normalizes provider JSON keys to camelCase.
- Hugging Face `cardData` and `model.config` keep their authors' keys. Every other field is camelCase.
- Results contain media URLs. Ritaglio leaves the files on the source host.
- In tests, pass `fetch` that returns fixed `Response` objects instead of calling the network.
