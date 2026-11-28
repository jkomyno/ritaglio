---
name: ritaglio
description: Extract readable Markdown and metadata from a public URL with the ritaglio npm package. Covers web articles, X or Twitter posts and threads, Reddit posts, arXiv papers, GitHub repository READMEs, and Hugging Face model and dataset cards. Use when code needs to turn a link into Markdown, cite a paper or repository, read a post or thread, or handle a RitaglioError code. Do not use for changing Ritaglio itself.
---

# Extracting a URL with Ritaglio

Ritaglio turns a public URL into Markdown plus typed metadata. It is ESM only, needs Node.js 24.11 or later (or Bun), and has no root import: each source has its own subpath.

## Pick the import

| Import                 | Function             | Pass                                            | Reference                                   |
| ---------------------- | -------------------- | ----------------------------------------------- | ------------------------------------------- |
| `ritaglio/article`     | `extractArticle`     | Any public HTML article URL                     | [article.md](references/article.md)         |
| `ritaglio/x`           | `extractX`           | An `x.com` or `twitter.com` post URL            | [x.md](references/x.md)                     |
| `ritaglio/reddit`      | `extractReddit`      | A Reddit permalink or `redd.it` link            | [reddit.md](references/reddit.md)           |
| `ritaglio/arxiv`       | `extractArxiv`       | An arXiv abstract, HTML, or PDF URL             | [arxiv.md](references/arxiv.md)             |
| `ritaglio/github`      | `extractGitHub`      | A public GitHub repository root URL             | [github.md](references/github.md)           |
| `ritaglio/huggingface` | `extractHuggingFace` | A public Hugging Face model or dataset root URL | [huggingface.md](references/huggingface.md) |

Route by host: use the dedicated source for `x.com`, `twitter.com`, `reddit.com`, `redd.it`, `arxiv.org`, `github.com`, and `huggingface.co`, and `ritaglio/article` for everything else. Each function throws `invalid_url` before any request when the URL is not its kind, so a wrong route fails fast and costs nothing.

## Call it

```ts
import { extractArticle } from 'ritaglio/article'

const article = await extractArticle(url, { timeoutMs: 10_000 })

console.log(article.markdown)
```

Every function takes the URL and an options object, and returns an object with `markdown` plus source-specific fields. Every options object accepts:

- `fetch`: a replacement `(url, init) => Promise<Response>`. Use it to add a proxy, a cache, a custom `User-Agent`, or deterministic test fixtures. Keep `init.signal` and the other headers.
- `signal`: an `AbortSignal`. Aborting rethrows the signal's reason, not a Ritaglio error.
- `timeoutMs`: one deadline for the whole extraction, default 20000.

Credentials come only from an `env` object you pass, never from `process.env`: `env.GH_TOKEN` for GitHub, `env.HF_TOKEN` for Hugging Face, and `env.REDDIT_ACCESS_TOKEN` for Reddit. Every source works without them.

## Handle failures

Failures throw a source subclass of `RitaglioError` (`ArticleError`, `XError`, `RedditError`, `ArxivError`, `GitHubError`, `HuggingFaceError`) with `code`, `moduleName`, and the upstream HTTP `status` when a response caused it. Branch on `code` with `isRitaglioError` from `ritaglio/errors`, not on `instanceof` or on the message.

| Code                  | Meaning                                                    | What to do                                                   |
| --------------------- | ---------------------------------------------------------- | ------------------------------------------------------------ |
| `invalid_url`         | This source does not accept the URL.                       | Route to another source, or report the input as unsupported. |
| `unavailable`         | Missing, deleted, or not public.                           | Report it. Do not retry.                                     |
| `access_denied`       | The provider refused the request (HTTP 401 or 403).        | Pass a token through `env` where the source supports one.    |
| `rate_limited`        | The provider asked the caller to slow down.                | Retry later with backoff.                                    |
| `timeout`             | The extraction exceeded `timeoutMs`.                       | Retry once, or raise `timeoutMs`.                            |
| `response_too_large`  | A response exceeded the source's size limit.               | Report it. The limit is fixed.                               |
| `invalid_document`    | The response was not the expected document.                | Report it. An article URL that serves a PDF lands here.      |
| `upstream_failure`    | Other HTTP failure, unexpected redirect, or network error. | Retry later. Inspect `status` and `cause`.                   |
| `empty_repository`    | GitHub only: the repository has no commits.                | Report it.                                                   |
| `unsupported_content` | X only: the post has nothing Ritaglio can render.          | Report it.                                                   |

```ts
import { isRitaglioError } from 'ritaglio/errors'
import { extractGitHub } from 'ritaglio/github'

try {
  return await extractGitHub(url)
} catch (error) {
  if (isRitaglioError(error) && error.code === 'rate_limited') {
    return retryLater(url)
  }

  throw error
}
```

Each subpath exports its closed code list, such as `GITHUB_ERROR_CODES`. `EXTRACTION_ERROR_CODES` from `ritaglio/errors` lists the codes every source shares.

## Rules

- Use the result's `markdown` as the readable text. Cite `canonicalUrl`, or the source-specific citation URL named in its reference file.
- Do not fetch or parse the provider's response yourself. Ritaglio already validates redirects, caps response sizes, and normalizes fields to camelCase.
- Media stays on the source CDN. Results contain media URLs, not files.
- Hugging Face `cardData` and `model.config` keep their authors' keys. Every other field is camelCase.
- In tests, inject `fetch` with fixed `Response` objects instead of calling the network.
