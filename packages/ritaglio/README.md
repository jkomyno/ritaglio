# Ritaglio

Ritaglio turns public URLs into Markdown and typed metadata on the server. It reads web articles, X threads, Reddit posts, Hacker News threads, YouTube transcripts, arXiv papers, GitHub repositories, issues and pull requests, and Hugging Face model and dataset cards.

- [Quick start](#quick-start)
- [Read the result](#read-the-result)
- [Parse with your own schema](#parse-with-your-own-schema)
- [How `extract` routes a URL](#how-extract-routes-a-url)
- [Options](#options)
- [Handle errors](#handle-errors)
- [Call Ritaglio from an agent tool](#call-ritaglio-from-an-agent-tool)
- [Guard untrusted URLs](#guard-untrusted-urls)
- [Sources](#sources): [articles](#web-articles), [X](#x-posts-articles-and-threads), [Reddit](#reddit-posts), [Hacker News](#hacker-news-items), [YouTube](#youtube-videos), [arXiv](#arxiv-papers), [GitHub](#github-repositories), [Hugging Face](#hugging-face-models-and-datasets)
- [Discover literature and links](#discover-literature-and-links)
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

`extract` loads the reader for the URL. If no dedicated source matches, it tries to read the URL as an article. See the accepted formats and errors for each source. [Sources](#sources)

Ritaglio ships ESM only and runs on Node.js 24.11 or later and on Bun. Its one runtime dependency is `htmlparser2`.

## Read the result

Every result has eight shared fields.

| Field          | Type       | Value                                                                                                                                              |
| -------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `source`       | `SourceId` | `'article'`, `'arxiv'`, `'github'`, `'hackernews'`, `'huggingface'`, `'reddit'`, `'x'`, or `'youtube'`. Check it to read the fields of one source. |
| `canonicalUrl` | `string`   | The document's public page, not pinned to a version or commit.                                                                                     |
| `citationUrl`  | `string`   | The URL to cite. It is pinned to a version or commit when the provider offers one.                                                                 |
| `title`        | `string`   | Never empty.                                                                                                                                       |
| `markdown`     | `string`   | The readable document. See [Markdown safety](#markdown-safety).                                                                                    |
| `links`        | `string[]` | Unique HTTP and HTTPS links from the content, in order of first appearance. Image URLs are in `images`.                                            |
| `images`       | `string[]` | Unique http(s) image URLs embedded in `markdown`, in order of first appearance.                                                                    |

Source-specific fields are also at the top level. Check `source` to narrow the `Extraction` type.

```ts
import { extract } from 'ritaglio'

const doc = await extract('https://huggingface.co/openai/gpt-oss-20b')

if (doc.source === 'huggingface' && doc.repoType === 'model') {
  console.log(doc.commit, doc.model.architectures, doc.model.contextLength)
}
```

Results are plain JSON data, with no classes, dates, or functions. `JSON.stringify(doc)` keeps every field except those whose value is `undefined`.

## Parse with your own schema

Install the schema library your application uses. Pass its Standard Schema v1 schema and an extraction or extraction promise to `parseExtraction`. TypeScript infers the result from the schema's output type. [Standard Schema](https://standardschema.dev/)

### Zod

```ts
import { extract } from 'ritaglio'
import { parseExtraction } from 'ritaglio/schema'
import * as z from 'zod/mini'

const citation = z.object({ title: z.string(), citationUrl: z.string() })
const result = await parseExtraction(citation, extract('https://github.com/jkomyno/ritaglio'))
```

### ArkType

```js
import { type } from 'arktype'
import { extract } from 'ritaglio'
import { parseExtraction } from 'ritaglio/schema'

const citation = type({ title: 'string', citationUrl: 'string' })
const result = await parseExtraction(citation, extract('https://github.com/jkomyno/ritaglio'))
```

### Effect Schema

```js
import { Schema } from 'effect'
import { extract } from 'ritaglio'
import { parseExtraction } from 'ritaglio/schema'

const citation = Schema.toStandardSchemaV1(Schema.Struct({ title: Schema.String, citationUrl: Schema.String }))
const result = await parseExtraction(citation, extract('https://github.com/jkomyno/ritaglio'))
```

For Effect v3, use `Schema.standardSchemaV1`. `parseExtraction` awaits asynchronous decoders and returns any transformed value. If the schema reports a mismatch, read the original messages and paths in `SchemaError.issues`. Extraction failures keep their source error.

## How `extract` routes a URL

`classify(url)` returns the source and its cache key without making a request. For example, the PDF and abstract URLs for the same arXiv version share a key.

```ts
import { classify } from 'ritaglio'

classify('https://arxiv.org/pdf/2506.11992v2.pdf')
// { source: 'arxiv', key: 'arxiv:2506.11992v2', id: '2506.11992', abstractUrl: 'https://arxiv.org/abs/2506.11992v2', version: 2 }

classify('https://github.com/jkomyno/ritaglio/issues/1')?.source
// 'github'

classify('ftp://example.org/file')
// undefined
```

Ritaglio selects the first source that accepts the URL.

| Order | Source        | Accepts                                                                                                                                                                                               | `key`                                                                                              |
| ----- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 1     | `x`           | `https://` on `x.com` or `twitter.com` (with or without `www.`): `/{handle}/status/{id}`, `/i/status/{id}`, or `/{handle}/article/{id}`                                                               | `x:{id}`                                                                                           |
| 2     | `reddit`      | `https://` on `reddit.com` (`www.`, `old.`, `new.`, `np.`): `/r/{subreddit}/comments/{id}[/{slug}]` or `/comments/{id}`. Also `https://redd.it/{id}`                                                  | `reddit:{id}`, lowercased                                                                          |
| 3     | `hackernews`  | `http://` or `https://` on `news.ycombinator.com` (with or without `www.`) at `/item?id={id}`, with an optional fragment.                                                                             | `hackernews:{id}`                                                                                  |
| 4     | `youtube`     | `https://` on `youtube.com` (`www.`, `m.`, `music.`): `/watch?v={id}`, `/shorts/{id}`, `/live/{id}`, or `/embed/{id}`. Also `https://youtu.be/{id}` and `https://www.youtube-nocookie.com/embed/{id}` | `youtube:{id}`                                                                                     |
| 5     | `arxiv`       | `https://` on `arxiv.org` (with or without `www.`): `/abs/{id}`, `/html/{id}`, or `/pdf/{id}`, with an optional `v{n}` and, for PDF, `.pdf`                                                           | `arxiv:{id}` or `arxiv:{id}v{n}`                                                                   |
| 6     | `github`      | `https://` on `github.com` (with or without `www.`): a repository root, `/{owner}/{name}/issues/{number}`, or `/{owner}/{name}/pull/{number}`.                                                        | `github:{owner}/{name}` in lowercase, plus the issue or PR path and any supported comment fragment |
| 7     | `huggingface` | `https://huggingface.co/{id}` for a model, `https://huggingface.co/datasets/{id}` for a dataset. `{id}` is `{owner}/{name}` or `{name}`                                                               | `huggingface:{model or dataset}:{id}`                                                              |
| 8     | `job`         | `https://` posting URLs on Ashby, Gem, Greenhouse, Lever, Recruitee, SmartRecruiters, Teamtailor, Wellfound, Workable, Workday, and Y Combinator. See [job postings](#job-postings)                   | `job:{board}:` and the posting's path, as `job:greenhouse:{company}/{id}`                          |
| 9     | `article`     | Any other `http://` or `https://` URL without a user name or password                                                                                                                                 | `article:` and the URL without its fragment or tracking parameters                                 |

Hacker News accepts HTTP and HTTPS item permalinks. Other dedicated sources require HTTPS. The article reader also handles unmatched paths such as Hugging Face Spaces and YouTube channels.

Pass `sources` to limit which sources can run. If none accepts the URL, `classify` returns `undefined` and `extract` throws `invalidUrl`. TypeScript narrows the result to the sources you list.

```ts
import { extract } from 'ritaglio'

// Type: ArxivExtraction | GitHubExtraction | GitHubWorkItemExtraction
const paperOrRepo = await extract('https://github.com/jkomyno/ritaglio', { sources: ['arxiv', 'github'] })
```

## Options

`extract` takes the URL and an optional `ExtractOptions` object.

```ts
import type { ClassifyOptions, Extraction, ExtractOptions, UrlReference } from 'ritaglio'

declare function extract(url: string, options?: ExtractOptions): Promise<Extraction>
declare function classify(url: string, options?: ClassifyOptions): UrlReference | undefined
```

| Option        | Type                               | Default                                              | Effect                                                                                                                                           |
| ------------- | ---------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `timeoutMs`   | `number`                           | `20000`                                              | One deadline for the whole extraction, across all its requests. `Infinity` turns it off. Any other value must be above 0 and at most 2147483647. |
| `signal`      | `AbortSignal`                      | none                                                 | Aborting rejects with the signal's reason, not with a Ritaglio error.                                                                            |
| `fetch`       | `(url, init) => Promise<Response>` | `globalThis.fetch`                                   | Makes every request, including each redirect hop. Pass `init` on unchanged. See [Guard untrusted URLs](#guard-untrusted-urls).                   |
| `env`         | `CredentialEnv`                    | none                                                 | Credentials, read by name. Pass `process.env` or an object literal.                                                                              |
| `sources`     | `SourceId[]`                       | every source                                         | The sources that may run. An empty list or an unknown name throws `invalidOptions`.                                                              |
| `article`     | `{ feed, preferMarkdown, pdf }`    | `{ feed: 'auto', preferMarkdown: false, pdf: true }` | Settings for web articles. See [Web articles](#web-articles).                                                                                    |
| `x`           | `{ mode, transcripts }`            | `{ mode: 'thread', transcripts: true }`              | Settings for X. See [X](#x-posts-articles-and-threads).                                                                                          |
| `reddit`      | `{ provider }`                     | from `env`                                           | Settings for Reddit. See [Reddit](#reddit-posts).                                                                                                |
| `github`      | `{ licenses, languages }`          | `{ licenses: true, languages: true }`                | Settings for GitHub repositories. See [GitHub](#github-repositories).                                                                            |
| `hackernews`  | `{ maxComments }`                  | `{ maxComments: 50 }`                                | Settings for Hacker News. See [Hacker News](#hacker-news-items).                                                                                 |
| `huggingface` | `{ revision }`                     | the default branch                                   | Settings for Hugging Face. See [Hugging Face](#hugging-face-models-and-datasets).                                                                |
| `youtube`     | `{ timestamps, publishedAt }`      | `{ timestamps: true, publishedAt: true }`            | Settings for YouTube. See [YouTube](#youtube-videos).                                                                                            |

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

Use `isRitaglioError` from `ritaglio/errors` to handle a Ritaglio failure by `code`. An abort rejects with `signal.reason`.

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

| Field          | Type                  | Value                                                                                                                                           |
| -------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `code`         | `string`              | One of the codes below.                                                                                                                         |
| `moduleName`   | `RitaglioModuleName`  | The entry that threw it, such as `'ritaglio'`, `'ritaglio/github'`, or `'ritaglio/schema'`.                                                     |
| `message`      | `string`              | A sentence for logs and people. Do not parse it.                                                                                                |
| `status`       | `number \| undefined` | The upstream HTTP status, when a response caused the failure.                                                                                   |
| `retryAfterMs` | `number \| undefined` | With `rateLimited` only: milliseconds until the provider accepts another request, when it said so.                                              |
| `contentType`  | `string \| undefined` | With `invalidDocument` only: the media type of a response the source does not read, or of a PDF it could not read, such as `'application/pdf'`. |
| `cause`        | `unknown`             | The underlying error, such as a network error.                                                                                                  |

`error.toJSON()` returns `{ name, moduleName, code, message, status?, retryAfterMs?, contentType? }`, so `JSON.stringify(error)` keeps the message. An `ArticleError` adds [`page`](#pages-that-cannot-be-read) when the page described itself. The agent tool below returns it to the model.

| Code                 | Thrown by                          | Meaning                                                                                                                                       | What to do                                                                                      |
| -------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `invalidUrl`         | router and sources                 | No allowed source accepts the URL. Ritaglio throws before making a request.                                                                   | Report the URL as unsupported or widen `sources`.                                               |
| `invalidOptions`     | router and sources                 | Invalid options, such as `timeoutMs`, `sources`, `maxComments`, or an empty Hugging Face `revision`. Ritaglio throws before making a request. | Fix the call before retrying.                                                                   |
| `unavailable`        | every source                       | The document does not exist, was removed, or is not public.                                                                                   | Do not retry. Report it.                                                                        |
| `accessDenied`       | every source                       | The provider refused the request (HTTP 401 or 403).                                                                                           | Pass a token in `env` for GitHub, Hugging Face, or Reddit. Otherwise report it.                 |
| `rateLimited`        | every source                       | The provider asked the caller to slow down (HTTP 429, or a GitHub 403 with rate-limit headers).                                               | Wait `retryAfterMs` when set, otherwise back off, then retry. For GitHub, pass `GH_TOKEN`.      |
| `timeout`            | every source                       | The extraction exceeded `timeoutMs`.                                                                                                          | Retry once, or raise `timeoutMs`.                                                               |
| `responseTooLarge`   | every source                       | A response exceeded the source's size limit. See [Network rules](#network-rules).                                                             | Do not retry. The limits are fixed.                                                             |
| `invalidDocument`    | every source and `ritaglio/schema` | The response could not be read as the expected document, or the extracted document failed the caller's schema.                                | For a schema error, inspect `issues`. For a response of another media type, read `contentType`. |
| `upstreamFailure`    | every source                       | Any other HTTP failure, an unexpected redirect, a network error, or an error thrown by your `fetch`.                                          | Retry later with backoff. Read `status` and `cause`.                                            |
| `emptyRepository`    | `ritaglio/github`                  | The repository exists but has no commits.                                                                                                     | Do not retry. Report it.                                                                        |
| `unsupportedContent` | `ritaglio/x`                       | The root post has no text, media, or article content that Ritaglio can render.                                                                | Do not retry. Report it.                                                                        |

`isRitaglioError(error, 'ritaglio/github')` narrows `error.code` to GitHub's codes. You can also check `moduleName` after calling `isRitaglioError(error)`. The guard recognizes errors from duplicate copies of Ritaglio.

`ritaglio/errors` also exports `ERROR_CODES`, the closed list of codes for each module name, and `EXTRACTION_ERROR_CODES`, the codes every source shares. Each source subpath exports its own list, such as `GITHUB_ERROR_CODES`. The root exports `ROUTER_ERROR_CODES` and `RouterError`.

## Call Ritaglio from an agent tool

This tool wrapper returns Markdown and a citation on success. For a Ritaglio error, it returns the error code and whether a retry might help.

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

Ritaglio limits the URLs and raw HTML it emits outside code spans and blocks.

- Every link and image destination is an absolute `http://` or `https://` URL without a user name or password.
- The only raw HTML is `<br>` inside table cells (articles, GitHub, Hugging Face), `<em>` and `</em>` where X italic and bold overlap, and HTML comments. Ritaglio writes two comments: the empty `<!---->`, which separates adjacent runs of text in arXiv Markdown, and `<!-- page 3 -->`, which marks the start of a PDF page.

Ritaglio escapes or converts author HTML and drops URL schemes such as `javascript:` from Markdown links. It keeps verbatim input in Reddit's `authorMarkdown` and Hugging Face's `card.authorMarkdown`. Treat those fields as untrusted input. Ritaglio escapes YouTube descriptions and transcripts as plain text.

## Sources

Import a source subpath to call that source directly and get its result type. The table also lists the schema and error helpers.

| Subpath                | Function                                       | Result                                         | Error class        | Codes                     |
| ---------------------- | ---------------------------------------------- | ---------------------------------------------- | ------------------ | ------------------------- |
| `ritaglio`             | `extract`, `classify`                          | `Extraction`                                   | `RouterError`      | `ROUTER_ERROR_CODES`      |
| `ritaglio/article`     | `extractArticle`                               | `ArticleExtraction`                            | `ArticleError`     | `ARTICLE_ERROR_CODES`     |
| `ritaglio/x`           | `extractX`                                     | `XExtraction`                                  | `XError`           | `X_ERROR_CODES`           |
| `ritaglio/reddit`      | `extractReddit`                                | `RedditExtraction`                             | `RedditError`      | `REDDIT_ERROR_CODES`      |
| `ritaglio/hackernews`  | `extractHackerNews`                            | `HackerNewsExtraction`                         | `HackerNewsError`  | `HACKERNEWS_ERROR_CODES`  |
| `ritaglio/youtube`     | `extractYouTube`                               | `YouTubeExtraction`                            | `YouTubeError`     | `YOUTUBE_ERROR_CODES`     |
| `ritaglio/arxiv`       | `extractArxiv`                                 | `ArxivExtraction`                              | `ArxivError`       | `ARXIV_ERROR_CODES`       |
| `ritaglio/github`      | `extractGitHub`, `extractGitHubWorkItem`       | `GitHubExtraction`, `GitHubWorkItemExtraction` | `GitHubError`      | `GITHUB_ERROR_CODES`      |
| `ritaglio/huggingface` | `extractHuggingFace`                           | `HuggingFaceExtraction`                        | `HuggingFaceError` | `HUGGINGFACE_ERROR_CODES` |
| `ritaglio/job`         | `extractJob`                                   | `JobExtraction`                                | `JobError`         | `JOB_ERROR_CODES`         |
| `ritaglio/discovery`   | `discover`, `linkProvider`, `openAlexProvider` | `DiscoveryResult`                              |                    |                           |
| `ritaglio/schema`      | `parseExtraction`                              | Schema output                                  | `SchemaError`      | `SCHEMA_ERROR_CODES`      |
| `ritaglio/errors`      | `isRitaglioError`                              |                                                | `RitaglioError`    | `ERROR_CODES`             |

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

Ritaglio reads the publisher's HTML without running JavaScript. To request Markdown with HTML as a fallback, pass `preferMarkdown: true` to `extractArticle`. Pass `{ article: { preferMarkdown: true } }` to `extract`.

| Field           | Type                                      | Value                                                                                                                                             |
| --------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `authors`       | `string[]`                                | In publisher order. Empty when the page declares no authors.                                                                                      |
| `publishedAt`   | `string \| undefined`                     | As precise as the publisher gave it.                                                                                                              |
| `language`      | `string \| undefined`                     |                                                                                                                                                   |
| `description`   | `string \| undefined`                     |                                                                                                                                                   |
| `thumbnailUrl`  | `string \| undefined`                     |                                                                                                                                                   |
| `bodyFrom`      | `'page' \| 'feed' \| 'declared' \| 'pdf'` | Whether the body came from the page, from a matching RSS or Atom entry, from text the page declares outside its body, or from the pages of a PDF. |
| `pageCount`     | `number \| undefined`                     | `bodyFrom: 'pdf'` only. The number of pages in the PDF.                                                                                           |
| `pagesRead`     | `number \| undefined`                     | `bodyFrom: 'pdf'` only. How many pages were read, from the first. Lower than `pageCount` when the deadline came before the last page.             |
| `feedUrl`       | `string \| undefined`                     | The feed the page advertises.                                                                                                                     |
| `declaredLinks` | `ArticleDeclaredLink[] \| undefined`      | Up to 20 documentation or API links from the HTTP `Link` header or HTML head. Each has a `url`, `relations`, and optional media `type`.           |
| `job`           | `JobFacts \| undefined`                   | What a `JobPosting` the page declares states about the job, as on a company's own careers page. See [job postings](#job-postings).                |

`citationUrl` equals `canonicalUrl`, the page's declared canonical URL. `title` falls back to `canonicalUrl` when the page has no title, and then `markdown` has no title heading.

With the default `feed: 'auto'`, Ritaglio reads an advertised feed when the page body is shorter than 320 Markdown characters. Use `'prefer'` to use a matching feed entry whenever there is one. Use `'off'` to skip the feed.

When a URL answers with a PDF, Ritaglio downloads it and reads the text of each page, and sets `bodyFrom` to `'pdf'`. `markdown` holds each page after a `<!-- page 3 -->` comment, as for an [arXiv PDF](#arxiv-papers). `title`, `authors`, and `publishedAt` come from the PDF's own metadata: its title, its author, and the date it was created. A PDF without a title is named after its file. Pass `pdf: false` to leave PDFs alone.

```ts
import { extractArticle } from 'ritaglio/article'

const paper = await extractArticle('https://bitcoin.org/bitcoin.pdf')

if (paper.bodyFrom === 'pdf') {
  console.log(paper.pagesRead, 'of', paper.pageCount, 'pages')
}
```

Some pages draw their body with JavaScript, as job boards such as Ashby and Gem do. Ritaglio then reads the text the page declares instead, and sets `bodyFrom` to `'declared'`. A schema.org `JobPosting` in the page's JSON-LD replaces the page body when it is at least half as long, because it is the whole posting without the page's header and application form. A description of at least 200 words replaces a page body shorter than 320 Markdown characters. A `JobPosting` also gives `datePosted` as `publishedAt` and its hiring organization as the author when the page names none, whichever body Ritaglio keeps.

<details>
<summary>Details</summary>

- `markdown` keeps headings, code blocks, links, images, captions, lists, tables, TeX annotations, labeled tab content, FAQ answers, and paired footnotes. Labeled inline SVG diagrams link back to the source figure.
- A feed entry counts only when its URL matches the requested, redirected, or canonical article URL. A summary-only entry falls back to the page.
- For a Markdown response, Ritaglio cites the final URL and resolves relative links and images against that URL. Authors and thumbnails may be absent. Ritaglio returns declared links without fetching them.
- Ritaglio checks the byte order mark first, then the `Content-Type` charset, then the document's HTML or XML encoding declaration.
- An HTTP 403 throws `accessDenied` with `status: 403`.
- A PDF has no page limit. Ritaglio reads one page at a time and stops half a second before the deadline, so a long PDF on a slow machine returns its first pages with `pagesRead` below `pageCount` instead of throwing `timeout`. Raise `timeoutMs` to read further. A download that does not finish in time still throws `timeout`.
- A PDF over 32 MiB throws `responseTooLarge`. A PDF without any text, such as a scan, or one that cannot be parsed throws `invalidDocument` with `contentType: 'application/pdf'`. So does every PDF response under `pdf: false`, before anything is downloaded, so a caller can hand the URL to its own PDF reader without a second request to learn the type.
- PDF text does not keep the structure of headings, formulas, or tables, and a PDF result has no `links` or `images`.
- An `ArticleError` has a `page` field with the page's `title`, `description`, and `thumbnailUrl` when Ritaglio could not read the article but the publisher still described it. See [pages that cannot be read](#pages-that-cannot-be-read).

#### Pages that cannot be read

A paywalled or login-only article often answers HTTP 401, 402, or 403 with a page that still declares its title and preview image. Ritaglio keeps them on the error, so you can show the link as more than a bare URL:

```ts
import { ArticleError, extractArticle } from 'ritaglio/article'

try {
  await extractArticle('https://example.org/subscribers-only')
} catch (error) {
  if (error instanceof ArticleError && error.page) {
    console.log(error.code, error.page.title, error.page.thumbnailUrl)
  }
}
```

- For a refused request, `page` comes only from the Open Graph and Twitter card tags in the first 512 KiB of the response. Ritaglio ignores `<title>` there, because a block or challenge page names the block in it. A refused page without those tags leaves `page` undefined.
- For a page without a readable body, which throws `invalidDocument`, `page` holds the title, description, and image that a successful read would have returned.
- Every other failure leaves `page` undefined. `error.toJSON()` includes `page` when it is set.
- Without `instanceof`, check `isRitaglioError(error, 'ritaglio/article') && 'page' in error`.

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

Pass the URL of a public post. For a thread, pass the root post's URL. For an X article, pass the URL of the post that published it. The article ID can differ from the post ID. Ritaglio reads posts through FxEmbed without an X account or key.

| Field            | Type                                            | Value                                                                                                                                      |
| ---------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `posts`          | `[XPost, ...XPost[]]`                           | The root post first, then the author's own replies. Never empty.                                                                           |
| `thread`         | `'returned' \| 'unavailable' \| 'notRequested'` | `'returned'` when FxEmbed sent a thread list, `'unavailable'` when only the root post was available, `'notRequested'` with `mode: 'post'`. |
| `skippedPostIds` | `string[]`                                      | Same-author replies left out because they had nothing Ritaglio can render.                                                                 |

Each `XPost` has `id`, `postType` (`'post'`, `'note'`, or `'article'`), `canonicalUrl`, `author` (`name`, `handle`, `avatarUrl`), `publishedAt` as an ISO 8601 UTC timestamp, `title` for articles, `blocks`, `media`, an optional `quote`, and `warnings` about content Ritaglio dropped.

`title` is the X article title, or `{name} on X: "{text}"` with the first 80 characters of the root post's text. `markdown` holds every post in order, each with its source link. `citationUrl` is the root post's URL.

The default `mode: 'thread'` includes the author's own replies. Use `mode: 'post'` to read the linked post alone.

<details>
<summary>Details</summary>

- Ritaglio follows reply links through posts with the same author ID, and lists each post once.
- FxEmbed can return a partial thread and has no completeness marker.
- A deleted or protected post throws `unavailable`, including HTTP 401 and 403. A root post with nothing to render throws `unsupportedContent`.
- Images link to the image file. Videos have a direct link and a poster image when one exists. Video links are in `links`.
- Lines of a post that start with `-`, `*`, `+`, or `•` become list items, and so do numbered lines that count up from 1. Other lines stay as written.
- Mentions, hashtags, and cashtags that X links become links in `markdown` and `links`: `@handle` to `https://x.com/handle`, `#tag` to its hashtag page, and `$TICKER` to X's cashtag search. Text X did not link stays plain.

</details>

#### Read video captions

```ts
import { extractX } from 'ritaglio/x'

const { markdown, posts } = await extractX('https://x.com/nikos1/status/2130025011218174113', { mode: 'post' })

console.log(markdown)
console.log(posts[0].media.find((item) => item.type === 'video')?.transcript?.segments)
```

Ritaglio reads the published WebVTT captions of every video attached to a post or a quoted post. No option is needed. Each video with captions has a `transcript` with `text`, timed `segments` (`startMs`, `durationMs`, `text`), `language` when X supplies it, and `generated` to indicate X's auto-generated tracks. The post's own text stays in `blocks`. A video without captions has no `transcript`.

In `markdown`, a transcript is one blockquote directly under its video link. It starts with a `**Video transcript**` label, or `**Video transcript (auto-generated)**`. Each paragraph starts with its timestamp in bold. The transcript ends where the blockquote ends. A quoted post's transcript nests inside the quote.

```md
> **Video transcript (auto-generated)**
>
> **0:00** First paragraph of spoken text
>
> **1:00** Second paragraph
```

Each video costs one more request, and a video with captions costs another plus one for each caption segment. Set `transcripts: false` to skip them, so an extraction makes one request. For `extract` from the root import, use `{ x: { transcripts: false } }`.

Ritaglio selects the default non-forced caption track, or the first non-forced track when there is no default. It reads on-demand WebVTT tracks whose cues use the video timeline. If a caption read fails before the extraction deadline, the post keeps its text and video and adds `transcriptUnavailable` to `warnings`.

#### Find recent posts by account

```ts
import { extractX, listXPosts } from 'ritaglio/x'

const posts = await listXPosts('@dillon_mulroy', { query: 'lsm', limit: 10 })

for (const { canonicalUrl } of posts) {
  const { markdown } = await extractX(canonicalUrl, { mode: 'post' })
  console.log(markdown)
}
```

`listXPosts` takes a handle with or without `@` and reads the account's public Teapawt RSS feed without a key. It returns the account's own posts in feed order, with `id`, `canonicalUrl`, `authorHandle`, plain `text`, and an ISO `publishedAt` when available. Set `query` to filter the post text by a case-insensitive substring and `limit` to cap the number of matches.

Each call reads the recent posts exposed by one feed. For quotes, media, or richer content, pass a result's `canonicalUrl` to `extractX`.

### Reddit posts

```ts
import { extractReddit } from 'ritaglio/reddit'

const post = await extractReddit('https://redd.it/1y6f4ms')

console.log(post.title, post.subreddit, post.postType === 'link' ? post.destinationUrl : post.description)
```

Pass a submission permalink or a `redd.it` link to read one submission.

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

Set `provider` to choose a service. By default Ritaglio uses Reddit's API when you supply a token and Arctic Shift otherwise.

| You pass                  | Ritaglio reads from                                                 |
| ------------------------- | ------------------------------------------------------------------- |
| Only the URL              | The free Arctic Shift archive, without credentials.                 |
| `env.REDDIT_ACCESS_TOKEN` | Reddit's API, with that token.                                      |
| `provider: 'arcticShift'` | Arctic Shift, even when `env` holds a token. The token is not sent. |
| `provider: 'reddit'`      | Reddit's API. Without a token, Reddit's public JSON endpoint.       |

Archive snapshots can lag edits and removals. Removed and deleted posts throw `unavailable`, and so does an archived post that Arctic Shift marks as deleted later. [Arctic Shift ID lookup](https://github.com/ArthurHeitmann/arctic_shift/blob/master/api/README.md#id-lookup) · [Reddit Data API guide](https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki)

### Hacker News items

```ts
import { extractHackerNews } from 'ritaglio/hackernews'

const item = await extractHackerNews('https://news.ycombinator.com/item?id=8863', { maxComments: 20 })

console.log(item.title, item.commentCount, item.markdown)
```

Pass an HTTP or HTTPS `news.ycombinator.com/item?id={id}` permalink with a decimal ID. The `www.` prefix and fragments are accepted. A missing or non-numeric ID throws `invalidUrl` before any request. Both `canonicalUrl` and `citationUrl` use the HTTPS item permalink without the fragment.

| Field            | Type                   | Value                                                                                                                             |
| ---------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `id`             | `string`               | The decimal item ID.                                                                                                              |
| `kind`           | `'story' \| 'comment'` | The kind of item at the supplied permalink. Jobs and polls are stories.                                                           |
| `author`         | `string \| undefined`  | The Hacker News username when available.                                                                                          |
| `points`         | `number \| undefined`  | The item's score when Algolia supplies it.                                                                                        |
| `publishedAt`    | `string`               | An ISO 8601 UTC timestamp.                                                                                                        |
| `destinationUrl` | `string \| undefined`  | The outbound HTTP or HTTPS URL when the story links to a page.                                                                    |
| `commentCount`   | `number`               | All replies in the provider's tree, before trimming.                                                                              |
| `comments`       | `HackerNewsComment[]`  | Each reply has `id`, `author`, `publishedAt`, `depth`, body `markdown`, and nested `children`. Top-level replies have depth zero. |

Ritaglio keeps up to 50 replies by default. Use a non-negative safe integer for `maxComments`. Set it to zero to omit replies while keeping their count. With the router, pass `{ hackernews: { maxComments } }`. Replies are selected breadth-first in the provider's order at each level and rendered under their parents. When the limit trims the discussion, `markdown` says how many replies were kept.

`markdown` includes the item body and the retained replies, with each reply indented and its timestamp linked to its permalink. Paragraphs, emphasis, code, and safe links are converted from HTML. Other markup is escaped as text, so `images` is empty. A comment title falls back to the author's name and Hacker News.

Reading the item uses Algolia's public API without credentials. A missing, deleted, or dead item throws `unavailable`. A malformed response or a poll option throws `invalidDocument`, and HTTP 5xx throws `upstreamFailure`. HTTP 403 and 429 throw `accessDenied` and `rateLimited`. [Hacker News Search API](https://hn.algolia.com/api)

### YouTube videos

```ts
import { extractYouTube } from 'ritaglio/youtube'

const video = await extractYouTube('https://www.youtube.com/watch?v=jNQXAC9IVRw')

console.log(video.title, video.author, video.publishedAt)
console.log(video.transcript?.language, video.transcript?.text)
```

Pass a `watch` page, a `youtu.be` link, a Short, a live stream, or an embed. Ritaglio uses YouTube's InnerTube player endpoint without an API key or account. It reads the title, description, and captions in the spoken language when it can identify that language.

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

By default, Ritaglio starts each transcript paragraph with a timestamp link. Set `timestamps: false` for plain paragraphs. `transcript.segments` keeps its timings in both cases.

```ts
import { extract } from 'ritaglio'

const doc = await extract('https://youtu.be/jNQXAC9IVRw', { youtube: { timestamps: false } })
```

The default `publishedAt: true` reads the publish date with a second player request. Set `publishedAt: false` to skip that request. A video with captions then takes two requests instead of three.

<details>
<summary>Details</summary>

- The spoken language comes from the audio track YouTube marks as original, on a dubbed video, or else from the automatic captions, which YouTube makes only in the spoken language. Captions the uploader wrote in that language win over automatic ones. When neither signal exists, Ritaglio reads the video's default caption track, which can be a translation.
- Ritaglio reads the selected caption track if there is one. The publish-date request runs in parallel when enabled. A failed date lookup leaves `publishedAt` absent.
- YouTube limits requests per IP address. On `rateLimited`, wait `retryAfterMs` when available before retrying. Cache results by `classify(url).key` to avoid repeat requests.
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
} else if (paper.format === 'pdf') {
  console.log(paper.pagesRead, paper.pageCount, paper.markdown)
} else {
  console.log(paper.abstract, paper.pdfUrl)
}
```

Ritaglio reads the paper from the first format that works: arXiv's HTML rendering, then the PDF, then the abstract. `formats` changes the order or leaves formats out.

```ts
import { extract } from 'ritaglio'
import { extractArxiv } from 'ritaglio/arxiv'

// Read the PDF even when arXiv has an HTML rendering. The result is typed as `format: 'pdf'`.
const fromPdf = await extractArxiv('https://arxiv.org/abs/2506.11992', { formats: ['pdf'] })

// Never download a PDF.
const light = await extractArxiv('https://arxiv.org/abs/2506.11992', { formats: ['html', 'abstract'] })

// Through the router.
const routed = await extract('https://arxiv.org/abs/2506.11992', { arxiv: { formats: ['pdf'] } })
```

Abstract, HTML, and PDF URLs read the same paper, and the URL's spelling does not choose the format. A URL with a version stays pinned to it, and a URL without one reads the latest version.

| Option    | Type                                | Value                                                                                       |
| --------- | ----------------------------------- | ------------------------------------------------------------------------------------------- |
| `formats` | `('html' \| 'pdf' \| 'abstract')[]` | The formats to try, in order, each at most once. Defaults to `['html', 'pdf', 'abstract']`. |

| Field         | Type                            | Value                                                                                                                                          |
| ------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `format`      | `'html' \| 'pdf' \| 'abstract'` | What `markdown` holds: the full text with formulas, the text of each PDF page, or the abstract alone.                                          |
| `skipped`     | `ArxivSkippedFormat[]`          | Each format tried before the returned one, with a `reason`: `'missing'`, `'invalidDocument'`, or `'responseTooLarge'`.                         |
| `id`          | `string`                        | Without the version, such as `2506.11992`.                                                                                                     |
| `version`     | `number`                        | The version read.                                                                                                                              |
| `abstractUrl` | `string`                        | The versioned abstract page. Equal to `citationUrl`.                                                                                           |
| `pdfUrl`      | `string`                        | The versioned PDF.                                                                                                                             |
| `htmlUrl`     | `string`                        | `format: 'html'` only.                                                                                                                         |
| `pageCount`   | `number`                        | `format: 'pdf'` only. The number of pages in the PDF.                                                                                          |
| `pagesRead`   | `number`                        | `format: 'pdf'` only. How many pages were read, from the first. Lower than `pageCount` when the deadline came before the last page.            |
| `authors`     | `string[]`                      |                                                                                                                                                |
| `abstract`    | `string`                        | As arXiv's metadata gives it, with TeX.                                                                                                        |
| `formulas`    | `ArxivFormula[]`                | Each has `mathml`, the author's `tex` when available, `markdownTex`, `display`, `sourceUrl`, and `section`. Empty unless `format` is `'html'`. |

`canonicalUrl` is the unversioned abstract page. Use a math-aware Markdown renderer for `markdown`. To render one equation, pass `formula.markdownTex` to `katex.renderToString` with `{ displayMode: formula.display }`.

<details>
<summary>Details</summary>

- A formula's `sourceUrl` points to the equation, or to its section when arXiv gives the equation no ID.
- `formula.tex` keeps the author's notation. For commands a paper defines, such as `\lfp`, Ritaglio reads the operator from arXiv's presentation MathML.
- When Ritaglio cannot convert an equation, `markdown` links to the original and `markdownTex` is absent.
- A format gives way to the next one when arXiv does not offer it, when it cannot be read, or when it is over the size limit. Any other failure, such as `rateLimited` or `timeout`, is thrown at once.
- When none of `formats` can be read, the call throws `unavailable`. Its message names each format and reason, and `cause` is the last failure. The default list always ends with the abstract, so it does not throw this way.
- For `format: 'pdf'`, `markdown` holds the abstract and then the text of each page after a `<!-- page 3 -->` comment. Pages without text are left out. PDF text does not keep the structure of formulas, headings, or tables.
- A PDF has no page limit. Ritaglio reads one page at a time and stops half a second before the deadline, so a very long PDF returns its first pages with `pagesRead` below `pageCount` instead of throwing `timeout`. Raise `timeoutMs` to read further. A PDF without any text, such as a scan, counts as unreadable.
- The PDF is read with [unpdf](https://github.com/unjs/unpdf), which is imported only when a PDF is read.

</details>

### GitHub repositories

```ts
import { extractGitHub } from 'ritaglio/github'

const repo = await extractGitHub('https://github.com/jkomyno/ritaglio', { env: { GH_TOKEN: process.env.GH_TOKEN } })

console.log(repo.repository, repo.stars, repo.commit, repo.readme?.path)
console.log(repo.licenseId, repo.licenses, repo.languages)
```

Pass a public repository root URL. Ritaglio reads the repository metadata, the languages, and the README and license files at the default branch's current commit.

| Field           | Type                            | Value                                                                                                                                                                |
| --------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `repository`    | `string`                        | `owner/name` as GitHub spells it. Equal to `title`.                                                                                                                  |
| `description`   | `string \| null`                |                                                                                                                                                                      |
| `defaultBranch` | `string`                        |                                                                                                                                                                      |
| `topics`        | `string[]`                      |                                                                                                                                                                      |
| `stars`         | `number`                        |                                                                                                                                                                      |
| `commit`        | `string`                        | The SHA that the README and the license files were read at.                                                                                                          |
| `readme`        | `GitHubReadme \| undefined`     | `path`, `sourceUrl` (the file at `commit`), and `markdown` (the README alone). Absent when the repository has no README.                                             |
| `licenseId`     | `string \| undefined`           | The SPDX identifier GitHub detects, such as `MIT`. Absent when there is no license or GitHub does not recognize it.                                                  |
| `licenses`      | `GitHubLicense[] \| undefined`  | Up to five license files from the root directory, each with `path`, `sourceUrl` (the file at `commit`), and `text` (the file as written). Empty when there are none. |
| `languages`     | `GitHubLanguage[] \| undefined` | The languages GitHub detects on the default branch, largest first, each with `name`, `bytes`, and `percentage`. Empty when there are none.                           |

`markdown` holds the name, the description, and the README. `citationUrl` is `readme.sourceUrl`, or the tree at `commit` when there is no README. Relative README links resolve within that commit.

File names match in any case and usual spelling, such as `readme.md`, `LICENCE`, `LICENSE-APACHE`, or `COPYING`. `markdown` leaves the license text out.

An extraction makes three requests to `api.github.com`. It reads the files from `raw.githubusercontent.com`, which does not count against the API rate limit, and never sends your token there. A README that is a symbolic link, sits in `docs` or `.github`, or is neither Markdown nor plain text takes a fourth API request, because GitHub renders it. So does looking for one in those directories when the root has none.

Set `languages: false` to save an API request, or `licenses: false` to skip the license files. With `extract`, pass them under `github`. `linkProvider` sets both to `false`.

Requests are anonymous unless `env` holds `GH_TOKEN` or `GITHUB_TOKEN`. Anonymous requests share GitHub's low rate limit. A repository without commits throws `emptyRepository`.

#### Issues and pull requests

Use `extract(url)` or import `extractGitHubWorkItem(url, options)` from `ritaglio/github`. The result includes `repository`, `number`, `author` (a login or `null`), and `state` (`'open'`, `'closed'`, or `'merged'`). Check `kind` for `'issue'` or `'pullRequest'` when using `extract`.

- `#issuecomment-…` selects a conversation comment. `#discussion_r…` selects a PR review comment. Ritaglio reads the selected comment directly and includes it in `comment` and `markdown`.
- `canonicalUrl` points to the issue or PR. `citationUrl` points to the selected comment if present. A missing comment or one belonging to a different work item throws `unavailable`.
- A work item URL without a supported comment fragment reads only the item body. PR tab URLs ending in `files`, `commits`, `checks`, or `conversation` resolve to the parent PR.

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

`revision` accepts a branch, tag, or commit. An empty string, `.`, or `..` throws `invalidOptions`.

<details>
<summary>Details</summary>

- Requests are anonymous unless `env` holds `HF_TOKEN`. Without a token, a missing or private repository throws `unavailable`: the Hub answers both with HTTP 401. With a token, an HTTP 401 throws `accessDenied`. For a gated repository, metadata stays available when its files are restricted.
- `parameters.knownByDtype` has typed counts such as `F16`, `BF16`, and `I8`. `byDtype` keeps every count under the Hub's spelling, including new dtypes.
- A GGUF variant's `quantization` is the label in its filename. Its `encoding` is the recognized file encoding, so `UD-Q8_K_XL` becomes `Q8_K_XL`. Ritaglio does not read tensor headers.
- `isSafetensorsDtype(value)` and `isGgufFileEncoding(value)` narrow an unknown value to its literal union. `safetensorsDtypeSchema` and `ggufFileEncodingSchema` are the same lists as JSON Schema enums, so `z.enum(safetensorsDtypeSchema.enum)` builds a Zod validator.

</details>

### Job postings

```ts
import { extractJob } from 'ritaglio/job'

const job = await extractJob('https://job-boards.greenhouse.io/planetscale/jobs/4052805009')

console.log(job.company, job.locations, job.workplace, job.salary?.text)
```

Pass a posting URL from a job board, or a company's own careers page. Ritaglio reads a board's public API when it has one, and otherwise the posting's page.

| Board             | Posting URL                                                  | Read from                                                     |
| ----------------- | ------------------------------------------------------------ | ------------------------------------------------------------- |
| `ashby`           | `jobs.ashbyhq.com/{company}/{id}`                            | The page's `JobPosting`                                       |
| `gem`             | `jobs.gem.com/{company}/{id}`                                | The page's description, and its preview image for the logo    |
| `greenhouse`      | `job-boards.greenhouse.io/{company}/jobs/{id}`, or `boards.` | The Job Board API, and the page's preview image for the logo  |
| `lever`           | `jobs.lever.co/{company}/{id}`, or `jobs.eu.`                | The postings API, and the page's `JobPosting` for the company |
| `recruitee`       | `{company}.recruitee.com/o/{slug}`                           | The careers site API                                          |
| `smartrecruiters` | `jobs.smartrecruiters.com/{company}/{id}`                    | The Posting API                                               |
| `teamtailor`      | `{company}.teamtailor.com/jobs/{id}`                         | The page's `JobPosting`                                       |
| `wellfound`       | `wellfound.com/jobs/{id}`                                    | The page                                                      |
| `workable`        | `apply.workable.com/{company}/j/{id}`                        | The careers API, and the account for the company              |
| `workday`         | `{company}.wd{n}.myworkdayjobs.com/{site}/job/{path}`        | The page's `JobPosting`                                       |
| `ycombinator`     | `ycombinator.com/companies/{company}/jobs/{id}`              | The page's `JobPosting`                                       |

Any other URL is read as a company's careers page, such as one on a board's custom domain. It must declare a schema.org `JobPosting`, or `extractJob` throws `invalidDocument`. `extract` cannot tell a careers page from an article by its URL, so it sends one to the article reader, whose result has the same facts under `job`.

| Field            | Type                                                                                 | Value                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `board`          | `JobBoard \| undefined`                                                              | One of `JOB_BOARDS`. Absent for a careers page.                                                  |
| `company`        | `string \| undefined`                                                                | The hiring company, as the board names it. Workday names the legal entity.                       |
| `companyLogoUrl` | `string \| undefined`                                                                |                                                                                                  |
| `locations`      | `string[]`                                                                           | Places the job is based in, in the board's order. Empty when the posting names none.             |
| `workplace`      | `'onSite' \| 'hybrid' \| 'remote' \| undefined`                                      | When the board states it, or a place names it, as in `Remote - EMEA`.                            |
| `employment`     | `'fullTime' \| 'partTime' \| 'contract' \| 'temporary' \| 'internship' \| undefined` |                                                                                                  |
| `department`     | `string \| undefined`                                                                | The team or department.                                                                          |
| `salary`         | `JobSalary \| undefined`                                                             | `text` always, and `currency` (ISO 4217), `min`, `max`, and `period` when the board states them. |
| `publishedAt`    | `string \| undefined`                                                                | ISO 8601. A calendar date stays a date, and a timestamp is in UTC.                               |
| `validThrough`   | `string \| undefined`                                                                | When the posting closes, in the same form.                                                       |
| `applyUrl`       | `string \| undefined`                                                                |                                                                                                  |

`markdown` opens with the title and a list of the facts above, then the posting's text. `citationUrl` equals `canonicalUrl`, the board's own URL for the posting.

<details>
<summary>Details</summary>

- Each request is anonymous. Lever and Workable take two: Lever's API does not name the company, and Workable names it in the account.
- A removed posting throws `unavailable`.
- `workplace` and `employment` read each board's own labels, such as `TELECOMMUTE`, `on_site`, `FullTime`, or `fulltime_permanent`. A label Ritaglio does not know leaves the field absent.
- A salary a board only shows as text, such as Wellfound's `$244k – $305k`, keeps that text and its figures. When the board states no pay, the first range on a line of the text that speaks of salary, pay, or compensation is the salary, with the period the line names.
- The `Posted` and `Closes` lines of `markdown` show the date alone. The fields keep the time a board states.

</details>

## Discover literature and links

`ritaglio/discovery` grows a literature collection from seed papers and topic terms, and selects the links a page mentions. It returns metadata with provenance, never Markdown, and it fetches a discovered URL only when the traversal expands it.

```ts
import { discover, linkProvider, openAlexProvider } from 'ritaglio/discovery'

const run = await discover({
  seeds: ['https://arxiv.org/abs/2607.13491'],
  providers: [
    openAlexProvider({
      query: ['"looped transformers"'],
      from: '2026-11-01',
      sort: 'balanced',
    }),
    linkProvider(),
  ],
  maxDepth: 1,
  maxRequests: 20,
  decide(candidate, provenance) {
    const { hostname } = new URL(candidate.url)

    return {
      keep: hostname === 'arxiv.org' || hostname === 'github.com',
      expand: provenance.relation === 'seed',
    }
  },
})

const papers = run.nodes.filter((node) => node.kept && new URL(node.url).hostname === 'arxiv.org')
const repositories = run.nodes.filter((node) => node.kept && new URL(node.url).hostname === 'github.com')
```

The traversal runs in stable breadth-first layers. Provider calls run concurrently up to `concurrency`, and results are applied in seed, provider, and match order, so a slow call does not reorder the output. Seeds and search matches are depth 0, even with `maxDepth: 0`. A provider's search can run without any seed, which is how a fresh preprint that cites none of your seeds still arrives.

Use a separate budget to follow the links in the README of a repository you select.

```ts
import { discover, linkProvider } from 'ritaglio/discovery'

const docs = await discover({
  seeds: ['https://github.com/jkomyno/ritaglio'],
  providers: [linkProvider()],
  maxDepth: 1,
  maxNodes: 25,
  maxRequests: 25,
  decide(candidate) {
    const github = new URL(candidate.url).hostname === 'github.com'

    return { keep: github, expand: github }
  },
})
```

`nodes.filter((node) => node.kept)` is your URL list. Metadata-only bridges stay in `nodes` with `kept: false` so every `edges` target resolves. Call `extract` when you want a document, with the same `fetch` guard.

### Discovery options

| Option         | Type                                | Default                     | Effect                                                                                                                                               |
| -------------- | ----------------------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `seeds`        | `(string \| DiscoveryCandidate)[]`  | `[]`                        | Roots. Each entry is an http(s) URL or a candidate. Credentials and other schemes throw before any request.                                          |
| `providers`    | `DiscoveryProvider[]`               | required                    | Search and expansion sources for this run.                                                                                                           |
| `decide`       | `(candidate, provenance) => Policy` | keep and expand every match | Runs for a seed and every match before any request. `keep` selects output, `expand` queues neighbors. `{ keep: false, expand: false }` drops a node. |
| `maxDepth`     | `number`                            | `1`                         | Hops from a root. Seeds and search matches are depth 0.                                                                                              |
| `maxNodes`     | `number`                            | `100`                       | Nodes retained, including unkept bridges.                                                                                                            |
| `maxEdges`     | `number`                            | `400`                       | Edges retained.                                                                                                                                      |
| `maxRequests`  | `number`                            | `100`                       | HTTP attempts through `context.fetch`, redirect hops included. `0` still runs providers that answer in memory and blocks network work.               |
| `perExpansion` | `number`                            | `25`                        | Matches one provider call may return. The provider reads it as `context.limit`.                                                                      |
| `concurrency`  | `number`                            | `4`                         | Provider calls and HTTP attempts in flight, from 1 to 4.                                                                                             |
| `timeoutMs`    | `number`                            | `20000`                     | One deadline for the whole traversal.                                                                                                                |
| `signal`       | `AbortSignal`                       | none                        | Aborting rejects with the signal's reason.                                                                                                           |
| `fetch`        | `Fetch`                             | `globalThis.fetch`          | Makes every request of the built-in providers, including each redirect hop.                                                                          |

`truncated` names the cap that stopped the run (`nodes`, `edges`, `requests`) or a partial provider page (`<provider>:page`). A configured `maxDepth` boundary is not a truncation.

A result has `nodes`, `edges`, `issues`, `truncated`, and `requests`. `requests` counts HTTP attempts. `issues` keeps provider failures without failing unrelated roots. Each edge carries `target` plus the provenance fields `parent`, `provider`, `relation`, `evidence`, and `depth`. Search evidence is the exact query. Link evidence is the citation URL of the referring extraction.

Ritaglio keys a resource by canonical URL identity. GitHub owner and repository case variants merge, as do the abstract, HTML, and PDF URLs of one arXiv work, including pinned versions and DOIs with their normalized DOI URL. The first spelling stays in `url`, and other spellings move to `aliases`, so a versioned URL remains available for `extract`. Navigation fragments are dropped. Query strings and source-specific anchors are kept, including a selected GitHub issue or PR comment.

### Built-in providers

`linkProvider()` expands a page's hyperlinks. It has no search. It runs the existing source readers through your `fetch` and `signal`, returns the extraction metadata as `source`, and turns `links` into `link` matches with the citation URL as evidence. A GitHub repository keeps its repository URL as the node identity. Its README blob is link evidence, not the node URL. A selected issue or PR comment keeps its anchored URL and is never aliased to the unanchored issue. A failed extraction becomes an issue on the parent node.

`openAlexProvider` searches works and walks citations. It resolves an OpenAlex work URL, a DOI link, or an arXiv URL. It prefers the arXiv URL when available and keeps verified DOI and OpenAlex URLs as aliases.

| Option       | Type                                    | Default       | Effect                                                                                               |
| ------------ | --------------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------- |
| `query`      | `string[]`                              | none          | Search terms or quoted phrases. Each entry is a separate query with its own share of `perExpansion`. |
| `from`, `to` | `string`                                | none          | Publication date bounds, as `YYYY-MM-DD`.                                                            |
| `venue`      | `string`                                | none          | An OpenAlex source ID such as `S4363606243`, or `NeurIPS` or `NIPS`.                                 |
| `sort`       | `'relevance' \| 'newest' \| 'balanced'` | `'relevance'` | Order of topic searches and incoming citations. See below.                                           |
| `directions` | `('references' \| 'cited-by')[]`        | both          | Citation directions to walk for a work candidate.                                                    |
| `apiKey`     | `string`                                | none          | Sent as `Authorization: Bearer` and never echoed in an issue or URL.                                 |

Search runs on its own, so a fresh preprint that cites none of your seeds can still arrive. A query, a date bound, and a venue are the filters the provider accepts.

- `from`, `to`, and `venue` filter topic searches and incoming citations. References keep their older outbound works, because a bibliography predates the window you set.
- `sort` orders topic searches and incoming citations. `'newest'` asks OpenAlex for publication date descending. `'balanced'` is opt-in: it splits each list's existing `perExpansion` share between a newest-first request and a default-order request. The odd slot goes to newest, and a share of one makes only the newest request. The two pages can overlap, Ritaglio dedupes their matches, and the extra request counts toward `maxRequests`.
- Outbound references keep OpenAlex's order in every mode, and `sort` does not change the date or venue filters or the citation semantics.
- A venue filter matches a work if any of its locations carries that source ID. A paper listed in the NeurIPS proceedings still matches when it also has an arXiv copy.
- OpenAlex may not have indexed a citation yet, so `cited-by` can return fewer matches than a term search. That is why the example runs both.
- When a work has neither a DOI nor an arXiv URL, the provider uses a landing page or its OpenAlex work URL and returns the metadata it has. Ritaglio deduplicates by identifier and URL aliases.

Use `rankLiterature(run, { terms, limit })` to score kept candidates locally after discovery.

### Write a provider

Implement `DiscoveryProvider` when your candidates come from somewhere the built-in providers do not cover, such as an index of local documents. `context.fetch`, `context.signal`, and `context.limit` keep the provider inside the same URL guard and the same budgets.

```ts
import type { DiscoveryProvider } from 'ritaglio/discovery'

const citedBy = new Map([['https://arxiv.org/abs/2607.13491', ['https://example.org/local-notes']]])

const localNotes: DiscoveryProvider = {
  name: 'local-notes',
  async expand(candidate, context) {
    const urls = citedBy.get(candidate.url) ?? []

    return {
      matches: urls.slice(0, context.limit).map((url) => ({ candidate: { url }, relation: 'link' })),
    }
  },
}
```

A provider returns `matches` in one `DiscoveryPage`, with `source` for metadata learned about the expanded parent and `truncated: true` when it had more matches than it returned. Ritaglio applies `decide` to every match before the next layer.

Your code can also read a local document yourself and pass the public URLs it links to as extra `seeds`. Ritaglio never reads a private file or a private repository on its own. `discover` validates the options and every seed before the first request.

## Network rules

All sources share the following request rules.

- Requests send `User-Agent: ritaglio (+https://github.com/jkomyno/ritaglio)` and `credentials: 'omit'`.
- Ritaglio follows up to five redirects in its own loop, through your `fetch`. Articles and job posting pages follow redirects to any origin. Every other source stays on the provider's origin, so a token never leaves it. A sixth redirect, a non-http(s) destination, or a destination with a user name or password throws `upstreamFailure`.
- Every request is a `GET`, except YouTube's player request, a `POST` with a JSON body. Your `fetch` receives the method and the body in `init`.
- Size limits per downloaded document: 2 MiB for X and Reddit, 4 MiB for Hacker News, job board APIs, and YouTube's player response, 8 MiB for articles, job posting pages, and GitHub, 12 MiB for Hugging Face, 16 MiB for arXiv pages and YouTube captions, and 32 MiB for a PDF, from arXiv or from any other URL. An oversized `Content-Length` fails before the body is read.
- When an extraction settles, Ritaglio aborts its requests still in flight, and the deadline applies even to a `fetch` that ignores `init.signal`.
- Ritaglio returns media URLs. It does not download images or videos.

## Agent skill

Ritaglio ships a skill in `skills/ritaglio` with the source imports, result fields, and error codes. If your agent reads skills from `node_modules`, it uses the version installed with the package. You can also install it from GitHub. [Agent Skills specification](https://agentskills.io/specification)

```sh
npx skills add jkomyno/ritaglio --skill ritaglio
```

## License

[MIT](https://github.com/jkomyno/ritaglio/blob/main/LICENSE)
