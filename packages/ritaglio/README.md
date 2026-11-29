# Ritaglio

Ritaglio turns a public URL into Markdown and typed metadata. It reads web articles, X posts and threads, Reddit posts, YouTube videos with their transcripts, arXiv papers, GitHub repositories, and Hugging Face model and dataset cards. It runs server-side, without a browser.

- [Quick start](#quick-start)
- [Read the result](#read-the-result)
- [How `extract` routes a URL](#how-extract-routes-a-url)
- [Options](#options)
- [Handle errors](#handle-errors)
- [Call Ritaglio from an agent tool](#call-ritaglio-from-an-agent-tool)
- [Guard untrusted URLs](#guard-untrusted-urls)
- [Sources](#sources): [articles](#web-articles), [X](#x-posts-articles-and-threads), [Reddit](#reddit-posts), [YouTube](#youtube-videos), [arXiv](#arxiv-papers), [GitHub](#github-repositories), [Hugging Face](#hugging-face-models-and-datasets)
- [Network rules](#network-rules)
- [Agent skill](#agent-skill)

## Quick start

```sh
npm install ritaglio
```

```ts
import { extract } from 'ritaglio'

const doc = await extract('https://arxiv.org/abs/2506.11992')

console.log(doc.source) // 'arxiv'
console.log(doc.title)
console.log(doc.citationUrl) // the abstract page of the version read, such as https://arxiv.org/abs/2506.11992v2
console.log(doc.markdown)
```

`extract` picks the source from the URL, imports only that source's code, and returns its result. Any public http(s) URL works: a URL that no dedicated source accepts is read as a web article.

Ritaglio ships ESM only and runs on Node.js 24.11 or later and on Bun. Its one runtime dependency is `htmlparser2`.

## Read the result

Every result has the same eight fields, whatever its source:

| Field           | Type       | Value                                                                                                                              |
| --------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `source`        | `SourceId` | `'article'`, `'arxiv'`, `'github'`, `'huggingface'`, `'reddit'`, `'x'`, or `'youtube'`. Check it to read the fields of one source. |
| `schemaVersion` | `1`        | The version of the result shape. It changes only when a result type changes incompatibly.                                          |
| `canonicalUrl`  | `string`   | The document's public page, not pinned to a version or commit.                                                                     |
| `citationUrl`   | `string`   | The URL to cite. It is pinned to a version or commit when the provider offers one.                                                 |
| `title`         | `string`   | Never empty.                                                                                                                       |
| `markdown`      | `string`   | The readable document. See [Markdown safety](#markdown-safety).                                                                    |
| `links`         | `string[]` | Unique http(s) link destinations from the content, in order of first appearance. Images are not included.                          |
| `images`        | `string[]` | Unique http(s) image URLs embedded in `markdown`, in order of first appearance.                                                    |

The fields of each source sit next to these, at the top level. `source` discriminates the `Extraction` union, so a check on it narrows the type:

```ts
import { extract } from 'ritaglio'

const doc = await extract('https://huggingface.co/openai/gpt-oss-20b')

if (doc.source === 'huggingface' && doc.repoType === 'model') {
  console.log(doc.commit, doc.model.architectures, doc.model.contextLength)
}
```

Results are plain JSON data, with no classes, dates, or functions. `JSON.stringify(doc)` keeps every field except those whose value is `undefined`.

## How `extract` routes a URL

`classify(url)` applies the same rule as `extract` without a request. It returns the source and a `key` that stays the same across different spellings of one document's URL, so you can cache and deduplicate on it:

```ts
import { classify } from 'ritaglio'

classify('https://arxiv.org/pdf/2506.11992v2.pdf')
// { source: 'arxiv', key: 'arxiv:2506.11992v2', id: '2506.11992', abstractUrl: 'https://arxiv.org/abs/2506.11992v2', version: 2 }

classify('https://github.com/jkomyno/ritaglio/issues/1')?.source
// 'article': GitHub reads repository root URLs only

classify('ftp://example.org/file')
// undefined
```

The sources below are tried in this order. The first one that accepts the URL wins:

| Order | Source        | Accepts                                                                                                                                                                                               | `key`                                       |
| ----- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| 1     | `x`           | `https://` on `x.com` or `twitter.com` (with or without `www.`): `/{handle}/status/{id}`, `/i/status/{id}`, or `/{handle}/article/{id}`                                                               | `x:{id}`                                    |
| 2     | `reddit`      | `https://` on `reddit.com` (`www.`, `old.`, `new.`, `np.`): `/r/{subreddit}/comments/{id}[/{slug}]` or `/comments/{id}`. Also `https://redd.it/{id}`                                                  | `reddit:{id}`, lowercased                   |
| 3     | `youtube`     | `https://` on `youtube.com` (`www.`, `m.`, `music.`): `/watch?v={id}`, `/shorts/{id}`, `/live/{id}`, or `/embed/{id}`. Also `https://youtu.be/{id}` and `https://www.youtube-nocookie.com/embed/{id}` | `youtube:{id}`                              |
| 4     | `arxiv`       | `https://` on `arxiv.org` (with or without `www.`): `/abs/{id}`, `/html/{id}`, or `/pdf/{id}`, with an optional `v{n}` and, for PDF, `.pdf`                                                           | `arxiv:{id}` or `arxiv:{id}v{n}`            |
| 5     | `github`      | `https://` on `github.com` (with or without `www.`): `/{owner}/{name}`, with an optional `.git` or trailing slash                                                                                     | `github:{owner}/{name}`, lowercased         |
| 6     | `huggingface` | `https://huggingface.co/{id}` for a model, `https://huggingface.co/datasets/{id}` for a dataset. `{id}` is `{owner}/{name}` or `{name}`                                                               | `huggingface:{model or dataset}:{id}`       |
| 7     | `article`     | Any other `http://` or `https://` URL without a user name or password                                                                                                                                 | `article:` and the URL without its fragment |

A URL on a known host with a path that its source rejects goes to `article`. So do `http://` URLs on the dedicated hosts, because the dedicated sources accept `https://` only. Hugging Face paths under `spaces`, `models`, `docs`, and its other site sections go to `article` too.

Pass `sources` to limit which sources may run. `classify` then returns `undefined` and `extract` throws `invalidUrl` for a URL that no listed source accepts. The result type narrows to the listed sources:

```ts
import { extract } from 'ritaglio'

// Type: Promise<ArxivExtraction | GitHubExtraction>
const paperOrRepo = await extract('https://github.com/jkomyno/ritaglio', { sources: ['arxiv', 'github'] })
```

## Options

`extract` takes the URL and an optional `ExtractOptions` object:

```ts
import type { ClassifyOptions, Extraction, ExtractOptions, UrlReference } from 'ritaglio'

declare function extract(url: string, options?: ExtractOptions): Promise<Extraction>
declare function classify(url: string, options?: ClassifyOptions): UrlReference | undefined
```

| Option        | Type                               | Default                                   | Effect                                                                                                                                           |
| ------------- | ---------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `timeoutMs`   | `number`                           | `20000`                                   | One deadline for the whole extraction, across all its requests. `Infinity` turns it off. Any other value must be above 0 and at most 2147483647. |
| `signal`      | `AbortSignal`                      | none                                      | Aborting rejects with the signal's reason, not with a Ritaglio error.                                                                            |
| `fetch`       | `(url, init) => Promise<Response>` | `globalThis.fetch`                        | Makes every request, including each redirect hop. Pass `init` on unchanged. See [Guard untrusted URLs](#guard-untrusted-urls).                   |
| `env`         | `CredentialEnv`                    | none                                      | Credentials, read by name. Pass `process.env` or an object literal.                                                                              |
| `sources`     | `SourceId[]`                       | every source                              | The sources that may run. An empty list or an unknown name throws `invalidOptions`.                                                              |
| `article`     | `{ feed }`                         | `{ feed: 'auto' }`                        | Settings for web articles. See [Web articles](#web-articles).                                                                                    |
| `x`           | `{ mode }`                         | `{ mode: 'thread' }`                      | Settings for X. See [X](#x-posts-articles-and-threads).                                                                                          |
| `reddit`      | `{ provider }`                     | from `env`                                | Settings for Reddit. See [Reddit](#reddit-posts).                                                                                                |
| `huggingface` | `{ revision }`                     | the default branch                        | Settings for Hugging Face. See [Hugging Face](#hugging-face-models-and-datasets).                                                                |
| `youtube`     | `{ timestamps, publishedAt }`      | `{ timestamps: true, publishedAt: true }` | Settings for YouTube. See [YouTube](#youtube-videos).                                                                                            |

Each source's settings apply only when that source runs, so one options object can carry settings for every source.

Ritaglio never reads `process.env` itself. It reads only these names from `env`, and an empty string counts as absent:

| Name                  | Source        | Effect                                                          |
| --------------------- | ------------- | --------------------------------------------------------------- |
| `GH_TOKEN`            | `github`      | Authenticates GitHub API requests, which raises the rate limit. |
| `GITHUB_TOKEN`        | `github`      | Read when `GH_TOKEN` is absent, as the `gh` CLI does.           |
| `HF_TOKEN`            | `huggingface` | Authenticates Hub requests.                                     |
| `REDDIT_ACCESS_TOKEN` | `reddit`      | Reads from Reddit's API instead of the Arctic Shift archive.    |

Every source works without credentials.

## Handle errors

Every failure throws a subclass of `RitaglioError` from `ritaglio/errors`. Use `isRitaglioError` in the `catch` clause and branch on `code`:

```ts
import { extract } from 'ritaglio'
import { isRitaglioError } from 'ritaglio/errors'

try {
  const doc = await extract('https://github.com/jkomyno/ritaglio', { env: process.env })

  console.log(doc.markdown)
} catch (error) {
  if (!isRitaglioError(error)) {
    throw error
  }

  if (error.code === 'rateLimited') {
    console.log('Retry in', error.retryAfterMs ?? 60_000, 'ms')
  } else {
    console.error(error.moduleName, error.code, error.message)
  }
}
```

A Ritaglio error has these fields:

| Field          | Type                  | Value                                                                                                            |
| -------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `code`         | `string`              | One of the codes below.                                                                                          |
| `moduleName`   | `RitaglioModuleName`  | The entry that threw it: `'ritaglio'` for the router, otherwise the source subpath, such as `'ritaglio/github'`. |
| `message`      | `string`              | A sentence for logs and people. Do not parse it.                                                                 |
| `status`       | `number \| undefined` | The upstream HTTP status, when a response caused the failure.                                                    |
| `retryAfterMs` | `number \| undefined` | With `rateLimited` only: milliseconds until the provider accepts another request, when it said so.               |
| `cause`        | `unknown`             | The underlying error, such as a network error.                                                                   |

`error.toJSON()` returns `{ name, moduleName, code, message, status?, retryAfterMs? }`, so `JSON.stringify(error)` keeps the message. The agent tool below returns it to the model.

| Code                 | Thrown by         | Meaning                                                                                                            | What to do                                                                                 |
| -------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `invalidUrl`         | every module      | The URL is not one this module accepts. From `extract`: no allowed source accepts it. Thrown before any request.   | Do not retry. Report the URL as unsupported, or widen `sources`.                           |
| `invalidOptions`     | every module      | An option is out of range: `timeoutMs`, `sources`, or an empty Hugging Face `revision`. Thrown before any request. | Fix the call. Do not retry.                                                                |
| `unavailable`        | every source      | The document does not exist, was removed, or is not public.                                                        | Do not retry. Report it.                                                                   |
| `accessDenied`       | every source      | The provider refused the request (HTTP 401 or 403).                                                                | Pass a token in `env` for GitHub, Hugging Face, or Reddit. Otherwise report it.            |
| `rateLimited`        | every source      | The provider asked the caller to slow down (HTTP 429, or a GitHub 403 with rate-limit headers).                    | Wait `retryAfterMs` when set, otherwise back off, then retry. For GitHub, pass `GH_TOKEN`. |
| `timeout`            | every source      | The extraction exceeded `timeoutMs`.                                                                               | Retry once, or raise `timeoutMs`.                                                          |
| `responseTooLarge`   | every source      | A response exceeded the source's size limit. See [Network rules](#network-rules).                                  | Do not retry. The limits are fixed.                                                        |
| `invalidDocument`    | every source      | A successful response was not the expected document. An article URL that serves a PDF lands here.                  | Do not retry. Report it.                                                                   |
| `upstreamFailure`    | every source      | Any other HTTP failure, an unexpected redirect, a network error, or an error thrown by your `fetch`.               | Retry later with backoff. Read `status` and `cause`.                                       |
| `emptyRepository`    | `ritaglio/github` | The repository exists but has no commits.                                                                          | Do not retry. Report it.                                                                   |
| `unsupportedContent` | `ritaglio/x`      | The root post has no text, media, or article content that Ritaglio can render.                                     | Do not retry. Report it.                                                                   |

`isRitaglioError(value)` narrows `error` to a union discriminated by `moduleName`, so `error.code` narrows to the codes of that module. `isRitaglioError(value, 'ritaglio/github')` narrows to one module. The guard checks the shape, not the class: it also recognizes an error from a duplicate copy of the package, which `instanceof` does not.

`ritaglio/errors` also exports `ERROR_CODES`, the closed list of codes for each module name, and `EXTRACTION_ERROR_CODES`, the codes every source shares. Each source subpath exports its own list, such as `GITHUB_ERROR_CODES`. The root exports `ROUTER_ERROR_CODES` and `RouterError`.

## Call Ritaglio from an agent tool

This wrapper gives a model a result it can read and an error it can act on. It never throws for a Ritaglio failure:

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

Tell the model to cite `citationUrl`. If the tool accepts URLs from a model or a user, also [guard them](#guard-untrusted-urls).

## Guard untrusted URLs

A web article can be any http(s) URL, and an article request follows redirects to any origin. A URL from a user, a model, or a document can therefore point at your internal network. Ritaglio has no URL policy of its own. Enforce yours in the `fetch` option: Ritaglio sends every request through it, and follows each redirect in its own loop, so your `fetch` also sees every hop.

This guard rejects any host that resolves to a private, loopback, or link-local address:

```ts
import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { extract, type Fetch } from 'ritaglio'

const privateRanges = new BlockList()

for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
] as const) {
  privateRanges.addSubnet(network, prefix, 'ipv4')
}

for (const [network, prefix] of [
  ['::', 127],
  ['fc00::', 7],
  ['fe80::', 10],
  ['::ffff:0:0', 96],
] as const) {
  privateRanges.addSubnet(network, prefix, 'ipv6')
}

const publicFetch: Fetch = async (url, init) => {
  const { hostname } = new URL(url)
  const host = hostname.replace(/^\[|\]$/g, '')
  const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true })

  for (const { address, family } of addresses) {
    if (privateRanges.check(address, family === 6 ? 'ipv6' : 'ipv4')) {
      throw new Error('Refusing to fetch ' + hostname + ': it resolves to a private address.')
    }
  }

  return fetch(url, init)
}

const doc = await extract('https://example.org/', { fetch: publicFetch })
```

- Pass `init` on unchanged. It sets `redirect: 'manual'`, which keeps redirects in Ritaglio's loop and so in your guard, and it carries the abort signal and the headers.
- An error thrown by your `fetch` rejects the call with `upstreamFailure`, and the error you threw is its `cause`.
- The address check and the connection resolve the name separately, so DNS rebinding can get past this guard. For a strict boundary, send the requests through an egress proxy that enforces the same rule.
- To allow only some sources, pass `sources`. For example, `sources: ['arxiv', 'github']` never reads an arbitrary web page.

### Markdown safety

`markdown` is safe to render, under these exact rules. Outside code spans and code blocks:

- Every link and image destination is an absolute `http://` or `https://` URL without a user name or password.
- The only raw HTML is `<br>` inside table cells (articles, GitHub, Hugging Face), `<em>` and `</em>` where X italic and bold overlap, and HTML comments. The only comment Ritaglio writes is the empty `<!---->`, which arXiv Markdown uses to separate adjacent runs of text.

None of these tags runs code or loads anything. Reddit posts and Hugging Face cards are written by their authors. Ritaglio escapes or converts their raw HTML and drops links with other schemes, such as `javascript:`. The verbatim text stays in Reddit's `authorMarkdown` and Hugging Face's `card.authorMarkdown`. Treat those two fields as untrusted input. YouTube descriptions and transcripts are plain text, and Ritaglio escapes them.

## Sources

Each source also has its own subpath. Import it directly when you only ever read one source: you skip the router and get that source's result type.

| Subpath                | Function              | Result                  | Error class        | Codes                     |
| ---------------------- | --------------------- | ----------------------- | ------------------ | ------------------------- |
| `ritaglio`             | `extract`, `classify` | `Extraction`            | `RouterError`      | `ROUTER_ERROR_CODES`      |
| `ritaglio/article`     | `extractArticle`      | `ArticleExtraction`     | `ArticleError`     | `ARTICLE_ERROR_CODES`     |
| `ritaglio/x`           | `extractX`            | `XExtraction`           | `XError`           | `X_ERROR_CODES`           |
| `ritaglio/reddit`      | `extractReddit`       | `RedditExtraction`      | `RedditError`      | `REDDIT_ERROR_CODES`      |
| `ritaglio/youtube`     | `extractYouTube`      | `YouTubeExtraction`     | `YouTubeError`     | `YOUTUBE_ERROR_CODES`     |
| `ritaglio/arxiv`       | `extractArxiv`        | `ArxivExtraction`       | `ArxivError`       | `ARXIV_ERROR_CODES`       |
| `ritaglio/github`      | `extractGitHub`       | `GitHubExtraction`      | `GitHubError`      | `GITHUB_ERROR_CODES`      |
| `ritaglio/huggingface` | `extractHuggingFace`  | `HuggingFaceExtraction` | `HuggingFaceError` | `HUGGINGFACE_ERROR_CODES` |
| `ritaglio/errors`      | `isRitaglioError`     |                         | `RitaglioError`    | `ERROR_CODES`             |

A source function takes the URL and its options: `timeoutMs`, `signal`, `fetch`, and `env`, plus that source's settings at the top level instead of under its name. It throws `invalidUrl` before any request when the URL is not its kind.

```ts
import { isRitaglioError } from 'ritaglio/errors'
import { extractGitHub } from 'ritaglio/github'

try {
  const repo = await extractGitHub('https://github.com/jkomyno/ritaglio', { env: process.env })

  console.log(repo.commit, repo.citationUrl)
} catch (error) {
  if (isRitaglioError(error, 'ritaglio/github') && error.code === 'emptyRepository') {
    console.log('The repository has no commits yet.')
  } else {
    throw error
  }
}
```

### Web articles

```ts
import { extractArticle } from 'ritaglio/article'

const article = await extractArticle('https://research.google/blog/supercharging-transformer-residual-connections/')

console.log(article.title, article.authors, article.publishedAt)
```

Ritaglio reads the publisher's HTML without running JavaScript. For documentation sites, `preferMarkdown: true` asks the publisher for native Markdown and accepts HTML as a fallback. With `extract`, pass `{ article: { preferMarkdown: true } }`.

| Field           | Type                                 | Value                                                                                                                                   |
| --------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `authors`       | `string[]`                           | In publisher order. Empty when the page declares no authors.                                                                            |
| `publishedAt`   | `string \| undefined`                | As precise as the publisher gave it.                                                                                                    |
| `language`      | `string \| undefined`                |                                                                                                                                         |
| `description`   | `string \| undefined`                |                                                                                                                                         |
| `thumbnailUrl`  | `string \| undefined`                |                                                                                                                                         |
| `bodyFrom`      | `'page' \| 'feed'`                   | Whether the body came from the page or from a matching RSS or Atom entry.                                                               |
| `feedUrl`       | `string \| undefined`                | The feed the page advertises.                                                                                                           |
| `declaredLinks` | `ArticleDeclaredLink[] \| undefined` | Up to 20 documentation or API links from the HTTP `Link` header or HTML head. Each has a `url`, `relations`, and optional media `type`. |

`citationUrl` equals `canonicalUrl`, the page's declared canonical URL. `title` falls back to `canonicalUrl` when the page has no title, and then `markdown` has no title heading.

Setting: `feed`. With `'auto'`, the default, Ritaglio reads the advertised feed when the page body is shorter than 320 Markdown characters. `'prefer'` uses a matching feed entry whenever there is one, and `'off'` never reads the feed.

<details>
<summary>Details</summary>

- `markdown` keeps headings, code blocks, links, images, captions, lists, tables, TeX annotations, labeled tab content, FAQ answers, and paired footnotes. Labeled inline SVG diagrams link back to the source figure.
- A feed entry counts only when its URL matches the requested, redirected, or canonical article URL. A summary-only entry falls back to the page.
- Native Markdown uses the final response URL for citations and resolves relative links and images against it. HTML preview metadata such as authors and thumbnails may be absent. Ritaglio returns declared links without fetching them.
- Ritaglio decodes pages and feeds by their declared charset: a byte order mark, then the `Content-Type` charset, then the document's own declaration.
- An HTTP 403 throws `accessDenied` with `status: 403`. A PDF response throws `invalidDocument`.

To identify your own fetcher to publishers, replace the `User-Agent` and keep the rest of `init`:

```ts
import { extractArticle } from 'ritaglio/article'

const article = await extractArticle('https://example.org/post', {
  fetch(url, init) {
    const headers = new Headers(init?.headers)

    headers.set('User-Agent', 'ExampleReader/1.0 (+https://example.org/reader)')

    return fetch(url, { ...init, headers })
  },
})
```

</details>

### X posts, articles, and threads

```ts
import { extractX } from 'ritaglio/x'

const { title, posts, thread, skippedPostIds } = await extractX('https://x.com/composio/status/2125633766869913685')

console.log(title, thread, skippedPostIds)
console.log(posts.map((post) => post.canonicalUrl))
```

Pass the URL of a public post. For a thread, pass the root post's URL. For an X article, pass the URL of the post that published it: a standalone article ID can differ from its post ID. Posts come from FxEmbed, so no X account or key is needed.

| Field            | Type                                            | Value                                                                                                                                      |
| ---------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `posts`          | `[XPost, ...XPost[]]`                           | The root post first, then the author's own replies. Never empty.                                                                           |
| `thread`         | `'returned' \| 'unavailable' \| 'notRequested'` | `'returned'` when FxEmbed sent a thread list, `'unavailable'` when only the root post was available, `'notRequested'` with `mode: 'post'`. |
| `skippedPostIds` | `string[]`                                      | Same-author replies left out because they had nothing Ritaglio can render.                                                                 |

Each `XPost` has `id`, `postType` (`'post'`, `'note'`, or `'article'`), `canonicalUrl`, `author` (`name`, `handle`, `avatarUrl`), `publishedAt`, `title` for articles, `blocks`, `media`, an optional `quote`, and `warnings` about content Ritaglio dropped.

`title` is the X article title, or `{name} on X: "{text}"` with the first 80 characters of the root post's text. `markdown` holds every post in order, each with its source link. `citationUrl` is the root post's URL.

Setting: `mode`. `'thread'`, the default, also returns the author's own replies. `'post'` returns the linked post alone.

<details>
<summary>Details</summary>

- Ritaglio follows reply links through posts with the same author ID, and lists each post once.
- FxEmbed can return a partial thread and has no completeness marker. [Provider behavior and a reproducible query](https://github.com/jkomyno/ritaglio/blob/main/docs/x-provider.md)
- A deleted or protected post throws `unavailable`, including HTTP 401 and 403. A root post with nothing to render throws `unsupportedContent`.
- Images link to the image file. Videos have a direct link and a poster image when one exists. Video links are in `links`.

</details>

### Reddit posts

```ts
import { extractReddit } from 'ritaglio/reddit'

const post = await extractReddit('https://redd.it/1y6f4ms')

console.log(post.title, post.subreddit, post.postType === 'link' ? post.destinationUrl : post.description)
```

Pass a submission permalink or a `redd.it` link. Ritaglio reads the submission only, not its comments.

| Field            | Type                        | Value                                                                                  |
| ---------------- | --------------------------- | -------------------------------------------------------------------------------------- |
| `postType`       | `'self' \| 'link'`          | Check it before reading `destinationUrl`.                                              |
| `destinationUrl` | `string`                    | Link posts only: the linked page.                                                      |
| `provider`       | `'arcticShift' \| 'reddit'` | Which service answered.                                                                |
| `id`             | `string`                    | The lowercase base36 post ID.                                                          |
| `subreddit`      | `string`                    |                                                                                        |
| `author`         | `string \| undefined`       | Absent for deleted accounts.                                                           |
| `description`    | `string \| undefined`       | The first paragraph as plain text, when the provider renders the post.                 |
| `thumbnailUrl`   | `string \| undefined`       |                                                                                        |
| `publishedAt`    | `string \| undefined`       | An ISO 8601 UTC timestamp.                                                             |
| `authorMarkdown` | `string`                    | The post body exactly as written. Untrusted: it may hold raw HTML and any link scheme. |

`markdown` holds the title, the body with raw HTML escaped, and a link to the destination of a link post. `links` starts with the destination.

Setting: `provider`. Without it, Ritaglio picks the provider from `env`:

| You pass                  | Ritaglio reads from                                                 |
| ------------------------- | ------------------------------------------------------------------- |
| Only the URL              | The free Arctic Shift archive, without credentials.                 |
| `env.REDDIT_ACCESS_TOKEN` | Reddit's API, with that token.                                      |
| `provider: 'arcticShift'` | Arctic Shift, even when `env` holds a token. The token is not sent. |
| `provider: 'reddit'`      | Reddit's API. Without a token, Reddit's public JSON endpoint.       |

Archive snapshots can lag edits and removals. Removed and deleted posts throw `unavailable`, and so does an archived post that Arctic Shift marks as deleted later. [Arctic Shift ID lookup](https://github.com/ArthurHeitmann/arctic_shift/blob/master/api/README.md#id-lookup) · [Reddit Data API guide](https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki)

### YouTube videos

```ts
import { extractYouTube } from 'ritaglio/youtube'

const video = await extractYouTube('https://www.youtube.com/watch?v=jNQXAC9IVRw')

console.log(video.title, video.author, video.publishedAt)
console.log(video.transcript?.language, video.transcript?.text)
```

Pass a video URL: a `watch` page, a `youtu.be` link, a Short, a live stream, or an embed. Ritaglio asks YouTube's InnerTube player endpoint, which YouTube's own apps use, so it needs no API key and no account. It reads the title, the description, and the captions in the language the video is spoken in.

| Field             | Type                             | Value                                                                                      |
| ----------------- | -------------------------------- | ------------------------------------------------------------------------------------------ |
| `id`              | `string`                         | The 11-character video ID. Its case matters.                                               |
| `author`          | `string`                         | The channel's name.                                                                        |
| `channelId`       | `string`                         |                                                                                            |
| `description`     | `string`                         | The description exactly as the uploader wrote it, as plain text. Empty when there is none. |
| `durationSeconds` | `number \| undefined`            | Absent for a live stream in progress.                                                      |
| `publishedAt`     | `string \| undefined`            | An ISO 8601 UTC timestamp.                                                                 |
| `thumbnailUrl`    | `string \| undefined`            | The largest thumbnail.                                                                     |
| `keywords`        | `string[]`                       | The uploader's tags.                                                                       |
| `transcript`      | `YouTubeTranscript \| undefined` | Absent when the video has no captions. See below.                                          |

`transcript` has `language` (the caption track's BCP 47 code, such as `en` or `pt-BR`), `generated` (`true` for YouTube's automatic speech recognition), `segments` (each with `startMs`, `durationMs`, and `text`), and `text` (the segments joined by spaces).

`markdown` holds the title, the description with its URLs as links, and the transcript under a `## Transcript` heading. Each transcript paragraph starts with a link to its moment in the video. `citationUrl` equals `canonicalUrl`, the `watch` page. `links` holds the description's URLs, not the timestamp links.

Setting: `timestamps`. `true`, the default, starts each transcript paragraph with its timestamp link. `false` writes the transcript as plain paragraphs, for reading or for a model's context. `transcript.segments` keeps the timings either way:

```ts
import { extract } from 'ritaglio'

const doc = await extract('https://youtu.be/jNQXAC9IVRw', { youtube: { timestamps: false } })
```

Setting: `publishedAt`. `true`, the default, reads the publish date with a second player request. `false` skips that request, so each video costs two requests instead of three, and `publishedAt` is absent. Turn it off when reading many videos.

<details>
<summary>Details</summary>

- The spoken language comes from the audio track YouTube marks as original, on a dubbed video, or else from the automatic captions, which YouTube makes only in the spoken language. Captions the uploader wrote in that language win over automatic ones. When neither signal exists, Ritaglio reads the video's default caption track, which can be a translation.
- An extraction makes three requests: the player request, then the caption track and a second player request for the publish date, in parallel. When the second one fails, `publishedAt` is absent and the extraction still succeeds. `publishedAt: false` skips it.
- YouTube limits requests per IP address. Past its limit, it answers 429, which throws `rateLimited`, or its bot check, which throws `accessDenied`. Cache results by `classify(url).key`, read a few videos at a time, back off on `rateLimited`, and route bulk reads through a proxy with `fetch`.
- A missing or removed video throws `unavailable`. A private or age-restricted video, or YouTube's "confirm you're not a bot" check, throws `accessDenied`.
- YouTube can change InnerTube without notice. Libraries such as [youtube-transcript-api](https://github.com/jdepoix/youtube-transcript-api) and [YouTube.js](https://github.com/LuanRT/YouTube.js) read it the same way.

</details>

### arXiv papers

```ts
import { extractArxiv } from 'ritaglio/arxiv'

const paper = await extractArxiv('https://arxiv.org/abs/2506.11992')

if (paper.format === 'html') {
  const equation = paper.formulas.find((formula) => formula.display)

  console.log(equation?.markdownTex, equation?.sourceUrl)
} else {
  console.log(paper.abstract, paper.pdfUrl)
}
```

Abstract, HTML, and PDF URLs read the same paper. A URL with a version stays pinned to it, and a URL without one reads the latest version.

| Field         | Type                   | Value                                                                                                                                       |
| ------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `format`      | `'html' \| 'abstract'` | `'html'` when arXiv has an HTML rendering. Otherwise `markdown` holds the abstract only.                                                    |
| `id`          | `string`               | Without the version, such as `2506.11992`.                                                                                                  |
| `version`     | `number`               | The version read.                                                                                                                           |
| `abstractUrl` | `string`               | The versioned abstract page. Equal to `citationUrl`.                                                                                        |
| `pdfUrl`      | `string`               | The versioned PDF, for a PDF processor.                                                                                                     |
| `htmlUrl`     | `string`               | `format: 'html'` only.                                                                                                                      |
| `authors`     | `string[]`             |                                                                                                                                             |
| `abstract`    | `string`               | As arXiv's metadata gives it, with TeX.                                                                                                     |
| `formulas`    | `ArxivFormula[]`       | Each has `mathml`, the author's `tex` when available, `markdownTex`, `display`, `sourceUrl`, and `section`. Empty for `format: 'abstract'`. |

`canonicalUrl` is the unversioned abstract page. Use a math-aware Markdown renderer for `markdown`. To render one equation, pass `formula.markdownTex` to `katex.renderToString` with `{ displayMode: formula.display }`.

<details>
<summary>Details</summary>

- A formula's `sourceUrl` points to the equation, or to its section when arXiv gives the equation no ID.
- `formula.tex` keeps the author's notation. For commands a paper defines, such as `\lfp`, Ritaglio reads the operator from arXiv's presentation MathML.
- When Ritaglio cannot convert an equation, `markdown` links to the original and `markdownTex` is absent.
- When the advertised HTML returns 404 or 410, `format` is `'abstract'`.

</details>

### GitHub repositories

```ts
import { extractGitHub } from 'ritaglio/github'

const repo = await extractGitHub('https://github.com/jkomyno/ritaglio', { env: { GH_TOKEN: process.env.GH_TOKEN } })

console.log(repo.repository, repo.stars, repo.commit, repo.readme?.path)
```

Pass a public repository root URL. Ritaglio reads the repository metadata and the README at the default branch's current commit.

| Field           | Type                        | Value                                                                                                                    |
| --------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `repository`    | `string`                    | `owner/name` as GitHub spells it. Equal to `title`.                                                                      |
| `description`   | `string \| null`            |                                                                                                                          |
| `defaultBranch` | `string`                    |                                                                                                                          |
| `topics`        | `string[]`                  |                                                                                                                          |
| `stars`         | `number`                    |                                                                                                                          |
| `commit`        | `string`                    | The SHA that the README was read at.                                                                                     |
| `readme`        | `GitHubReadme \| undefined` | `path`, `sourceUrl` (the file at `commit`), and `markdown` (the README alone). Absent when the repository has no README. |

`markdown` holds the name, the description, and the README. `citationUrl` is `readme.sourceUrl`, or the tree at `commit` when there is no README. Relative README links resolve within that commit.

Requests are anonymous unless `env` holds `GH_TOKEN` or `GITHUB_TOKEN`. Anonymous requests share GitHub's low rate limit. A repository without commits throws `emptyRepository`.

### Hugging Face models and datasets

```ts
import { extractHuggingFace } from 'ritaglio/huggingface'

const repo = await extractHuggingFace('https://huggingface.co/datasets/HuggingFaceFW/fineweb', { revision: 'main' })

if (repo.repoType === 'dataset') {
  console.log(repo.dataset.configurations, repo.revisionBytes)
} else {
  console.log(repo.model.architectures, repo.model.parameters, repo.model.variants)
}
```

Pass a public model or dataset root URL. Ritaglio resolves the revision, then reads the card, the model configuration, and the total file size at that commit. It does not download weights or dataset files.

| Field                           | Type                             | Value                                                                                                    |
| ------------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `repoType`                      | `'model' \| 'dataset'`           | Check it before reading `model` or `dataset`.                                                            |
| `model`                         | `ModelMetadata`                  | Models only. See below.                                                                                  |
| `dataset`                       | `DatasetMetadata`                | Datasets only: `tasks`, `formats`, `sizeCategories`, and `configurations` with their splits.             |
| `id`                            | `string`                         | `owner/name`. Equal to `title`.                                                                          |
| `commit`                        | `string`                         | The resolved revision's SHA.                                                                             |
| `revisionUrl`                   | `string`                         | The file tree at `commit`.                                                                               |
| `tags`, `languages`, `licenses` | `string[]`                       |                                                                                                          |
| `likes`, `downloads`            | `number \| undefined`            | When the Hub reports them.                                                                               |
| `gated`                         | `boolean \| string \| undefined` | The Hub's gating mode.                                                                                   |
| `revisionBytes`                 | `number \| undefined`            | Total file size at `commit`, across every format and variant.                                            |
| `usedStorageBytes`              | `number \| undefined`            | The storage the Hub reports for the whole repository.                                                    |
| `cardData`                      | `Record<string, unknown>`        | The card's front matter as the Hub parsed it, with the author's keys.                                    |
| `card`                          | `HuggingFaceCard \| undefined`   | `sourceUrl` (the README at `commit`) and `authorMarkdown` (the card body exactly as written; untrusted). |

`markdown` holds searchable metadata and the card body, with card HTML converted to Markdown. `citationUrl` is `card.sourceUrl`, or `revisionUrl` when there is no card.

`model` has `task`, `library`, `architectures`, `modelType`, `contextLength`, `baseModels`, `quantization` (`method`, `algorithm`, `tags`), `parameters` (`safetensors`, `gguf`, `byDtype`, `knownByDtype`), `variants` (weight files grouped by format, with pinned URLs and byte counts), and `config` (the model's `config.json`, verbatim). `cardData` and `model.config` keep their authors' keys. Every other field is camelCase.

Setting: `revision`, a branch, tag, or commit. An empty string, `.`, or `..` throws `invalidOptions`.

<details>
<summary>Details</summary>

- Requests are anonymous unless `env` holds `HF_TOKEN`. Without a token, a missing or private repository throws `unavailable`: the Hub answers both with HTTP 401. With a token, an HTTP 401 throws `accessDenied`. For a gated repository, metadata stays available when its files are restricted.
- `parameters.knownByDtype` has typed counts such as `F16`, `BF16`, and `I8`. `byDtype` keeps every count under the Hub's spelling, including new dtypes.
- A GGUF variant's `quantization` is the label in its filename. Its `encoding` is the recognized file encoding, so `UD-Q8_K_XL` becomes `Q8_K_XL`. Ritaglio does not read tensor headers.
- `isSafetensorsDtype(value)` and `isGgufFileEncoding(value)` narrow an unknown value to its literal union. `safetensorsDtypeSchema` and `ggufFileEncodingSchema` are the same lists as JSON Schema enums, so `z.enum(safetensorsDtypeSchema.enum)` builds a Zod validator.

</details>

## Network rules

Every source reads the network the same way:

- Requests send `User-Agent: ritaglio (+https://github.com/jkomyno/ritaglio)` and `credentials: 'omit'`.
- Ritaglio follows up to five redirects in its own loop, through your `fetch`. Articles follow redirects to any origin. Every other source stays on the provider's origin, so a token never leaves it. A sixth redirect, a non-http(s) destination, or a destination with a user name or password throws `upstreamFailure`.
- Every request is a `GET`, except YouTube's player request, a `POST` with a JSON body. Your `fetch` receives the method and the body in `init`.
- Size limits per downloaded document: 2 MiB for X and Reddit, 4 MiB for YouTube's player response, 8 MiB for articles and GitHub, 12 MiB for Hugging Face, and 16 MiB for arXiv and YouTube captions. An oversized `Content-Length` fails before the body is read.
- When an extraction settles, Ritaglio aborts its requests still in flight, and the deadline applies even to a `fetch` that ignores `init.signal`.
- Ritaglio returns media URLs. It does not download images or videos.

## Agent skill

The package ships an [Agent Skills](https://agentskills.io/specification) skill in `skills/ritaglio`. It tells coding agents which call reads a URL, which fields to use, and what to do for each error code. Tools that read skills from `node_modules` find the version that matches your installed Ritaglio. To install it from GitHub instead:

```sh
npx skills add jkomyno/ritaglio --skill ritaglio
```

## License

[MIT](https://github.com/jkomyno/ritaglio/blob/main/LICENSE)
