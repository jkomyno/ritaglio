# Ritaglio

Ritaglio turns a public URL into clean Markdown and typed metadata. It reads web articles, X and Reddit posts, arXiv papers, GitHub READMEs, and Hugging Face model and dataset cards, for server-side code that needs readable, citable text from a link.

## Install

```sh
npm install ritaglio
```

Ritaglio ships ESM only and runs on Node.js 24.11 or later and on Bun. Each source has its own import path, such as `ritaglio/article` or `ritaglio/x`, and the package has no root import.

## Quick start

```ts
import { extractArticle } from 'ritaglio/article'

const article = await extractArticle('https://research.google/blog/supercharging-transformer-residual-connections/')

console.log(article.title)
console.log(article.markdown)
```

Every source works the same way. Pass a URL, plus options when you need them, and get back `markdown` with fields specific to that source. Every function accepts `fetch`, `signal`, and `timeoutMs`. Failures throw an error with a typed `code` you can branch on.

## Sources

| Import path            | Function             | Pass                                       | Get back                                                         |
| ---------------------- | -------------------- | ------------------------------------------ | ---------------------------------------------------------------- |
| `ritaglio/article`     | `extractArticle`     | A public HTML article URL                  | `markdown`, `title`, `authors`, `links`, `images`, page metadata |
| `ritaglio/x`           | `extractX`           | A public `x.com` or `twitter.com` post URL | `markdown`, one entry per post in `posts`, and `thread`          |
| `ritaglio/reddit`      | `extractReddit`      | A Reddit permalink or `redd.it` link       | `markdown`, `title`, `author`, `body`, `destinationUrl`          |
| `ritaglio/arxiv`       | `extractArxiv`       | An arXiv abstract, HTML, or PDF URL        | `markdown`, `title`, `authors`, `formulas`, `pdfUrl`             |
| `ritaglio/github`      | `extractGitHub`      | A public repository root URL               | `markdown`, repository metadata, a commit-pinned `readme`        |
| `ritaglio/huggingface` | `extractHuggingFace` | A public model or dataset root URL         | `markdown`, `card`, `cardData`, `model` or `dataset` details     |

Errors from every source live in `ritaglio/errors`. See [Requests and errors](#requests-and-errors).

## Web articles

```ts
import { extractArticle } from 'ritaglio/article'

const article = await extractArticle('https://research.google/blog/supercharging-transformer-residual-connections/')

console.log(article.title, article.authors, article.publishedAt)
console.log(article.markdown)
```

Pass the URL of a public HTML article. Ritaglio reads the publisher's HTML and works without a browser or JavaScript execution.

Fields you'll use:

- `markdown`: the article in reading order, with headings, code blocks, links, images, captions, lists, tables, and available TeX annotations.
- `title` and `canonicalUrl`.
- `authors` in publisher order. An empty list means the page declares no authors.
- `publishedAt`, `language`, `description`, and `thumbnailUrl` when the page supplies them. Dates keep the precision the publisher gave.
- `links` and `images`, resolved against the page's URL or its HTML base URL.
- `source` (`'page'` or `'feed'`) and the discovered `feedUrl` when there is one.

Options: `feed` (`'auto'`, `'prefer'`, or `'off'`), `fetch`, `signal`, and `timeoutMs`.

<details>
<summary>Details</summary>

- Labeled inline SVG diagrams link back to the source figure and keep their descriptions and publisher-supplied chart readings.
- Markdown keeps labeled tab content, FAQ answers, and paired footnotes.
- The default `feed: 'auto'` tries an advertised RSS or Atom feed when the page body is shorter than 320 Markdown characters. `feed: 'prefer'` checks the feed first after discovery, and `feed: 'off'` reads the page only.
- A feed entry counts only when its URL matches the requested, redirected, or canonical article URL. RSS full content and embedded Atom HTML or XHTML qualify. A summary-only entry falls back to the page.
- Each downloaded document has an 8 MiB limit.
- An HTTP 403 throws `access_denied` with `status: 403`. A successful PDF response throws `invalid_document`.

To identify your own server-side fetcher to a publisher, pass a `fetch` that replaces the default `User-Agent` and keeps the other request headers and the abort signal:

```ts
const article = await extractArticle(url, {
  fetch(url, init) {
    const headers = new Headers(init?.headers)
    headers.set('User-Agent', 'ExampleReader/1.0 (+https://example.org/reader)')
    return fetch(url, { ...init, headers })
  },
})
```

For a server-side compatibility check, the macOS user agent for [Brave 1.100.59](https://github.com/brave/brave-browser/releases/tag/v1.100.59) was `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36`. On November 28, 2026, it produced the same Markdown as the default fetcher on [Manning’s book page](https://www.manning.com/books/knowledge-graphs-and-llms-in-action). Both requests to [ACM’s ePDF](https://dl.acm.org/doi/epdf/10.1145/3808346) received an HTTP 403 HTML challenge, which Ritaglio reports as `access_denied`.

</details>

## X posts, articles, and threads

```ts
import { extractX } from 'ritaglio/x'

const { markdown, posts, thread } = await extractX('https://x.com/composio/status/2125633766869913685')

console.log(markdown)
console.log(
  thread,
  posts.map((post) => post.canonicalUrl),
)
```

Pass the URL of a public post on `x.com` or `twitter.com`. For a same-author thread, pass the root post's URL. For an X article, use the URL of the post that published it, since a standalone article ID can differ from its publishing post ID.

Fields you'll use:

- `markdown`: every post in order, each with its own source link.
- `posts`: one entry per post, with `kind` (`'post'`, `'note'`, or `'article'`), `canonicalUrl`, `author`, `publishedAt`, normalized `blocks`, `media` URLs, an optional `quote`, and `warnings` about unsupported content.
- `thread`: `'returned'` when the provider supplied a thread list, `'unavailable'` when only the focal post could be established, or `'not_requested'` in post mode.

Options: `mode` (`'thread'` by default, or `'post'` for the linked post alone), `fetch`, `signal`, and `timeoutMs`.

<details>
<summary>Details</summary>

- Images link directly to the image file. Videos include a direct video link and a poster when one is available.
- Article illustrations stay next to their paragraphs. Quoted posts keep their attribution and media.
- Ritaglio follows parent links through posts with the same author ID. Each post appears once.
- Posts come from FxEmbed, which can return a partial thread list. [Provider behavior and reproducible query](docs/x-provider.md)
- A post with nothing to render throws `XError` with code `unsupported_content`.

</details>

## Reddit posts

```ts
import { extractReddit } from 'ritaglio/reddit'

const post = await extractReddit('https://redd.it/1y6f4ms')

console.log(post.title, post.author, post.subreddit)
console.log(post.body)
```

Pass a Reddit submission permalink or a `redd.it` post link. Extraction reads only the submission.

Fields you'll use:

- `title`, `author`, `subreddit`, and `canonicalUrl`, the discussion URL.
- `body`: the post's original Markdown. `markdown` adds the title and, for a link post, a link to its destination.
- `kind` (`'self'` or `'link'`), and `destinationUrl` for link posts.
- `description` (the first rendered paragraph as plain text), `thumbnailUrl`, and `publishedAt` (UTC) when available.
- `links`: the destination and the links in the rendered post.
- `source`: the provider that answered, for provenance.

Options: `source`, `env`, `fetch`, `signal`, and `timeoutMs`.

### Choosing a provider

| You pass                       | Ritaglio reads from                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------------ |
| Only the URL                   | The free Arctic Shift archive, without credentials.                                  |
| `env: { REDDIT_ACCESS_TOKEN }` | Reddit's API, with that approved read token.                                         |
| `source: 'arctic-shift'`       | Arctic Shift, even when `env` holds a token. The token is not sent.                  |
| `source: 'reddit'`             | Reddit's API. Without a token, Ritaglio calls Reddit's public JSON endpoint instead. |

Archive snapshots can lag edits and removals. [Arctic Shift ID lookup](https://github.com/ArthurHeitmann/arctic_shift/blob/master/api/README.md#id-lookup) · [Reddit Data API guide](https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki)

<details>
<summary>Details</summary>

- Ritaglio reads the token only from the `env` object you pass.
- Removed and deleted posts throw `unavailable`. So does an archived post that Arctic Shift marks as deleted later.

</details>

## arXiv papers

```ts
import { extractArxiv } from 'ritaglio/arxiv'

const paper = await extractArxiv('https://arxiv.org/abs/2506.11992')
console.log(paper.title, paper.authors, paper.version)

if (paper.format === 'html') {
  console.log(paper.markdown)
  const equation = paper.formulas.find((formula) => formula.display)
  console.log(equation?.markdownTex, equation?.sourceUrl)
} else {
  console.log(paper.abstract, paper.pdfUrl)
}
```

Pass an abstract, HTML, or PDF URL. All three resolve to the same paper. An explicit version stays pinned, and an unversioned URL resolves to the version arXiv advertises.

Fields you'll use:

- `format`: `'html'` when arXiv offers an HTML rendering, `'abstract'` otherwise.
- `id`, `version`, `title`, `authors`, `abstract`, and the versioned `abstractUrl` and `pdfUrl`. HTML papers also have `htmlUrl`.
- `markdown`: the whole paper for HTML papers, or the abstract.
- `formulas`: each with its original `mathml`, the author's `tex` when available, `markdownTex`, `display`, and a `sourceUrl`.
- `links`: the article's unique hyperlink destinations.

Options: `fetch`, `signal`, and `timeoutMs`.

Use a math-aware Markdown reader for the whole paper. To render a single equation, pass `formula.markdownTex` to `katex.renderToString` with `{ displayMode: formula.display }`.

<details>
<summary>Details</summary>

- Ritaglio parses arXiv's HTML with `htmlparser2`. Markdown keeps inline and display equations with the surrounding prose, resolves links and figure URLs, and omits site navigation.
- A formula's `sourceUrl` points to the equation, or to its containing section when arXiv supplies an ID.
- `formula.tex` keeps the original author notation. For paper-defined commands such as `\lfp`, Ritaglio reads the operator's letters, style, and scripts from arXiv's presentation MathML.
- If Ritaglio cannot convert a presentation and the source uses unsupported commands, Markdown links to the original equation and `markdownTex` is absent.
- KaTeX runs only in Ritaglio's tests.
- When arXiv offers only PDF, or its advertised HTML returns 404 or 410, `format` is `'abstract'`. You get abstract Markdown and a `pdfUrl` for a backend PDF processor. Abstract-only Markdown keeps unrecognized TeX commands in code spans.
- Requests only retrieve HTML.
- Network failures, rate limits, and malformed paper pages throw `ArxivError`.

</details>

## GitHub repositories

```ts
import { extractGitHub } from 'ritaglio/github'

const repo = await extractGitHub('https://github.com/jkomyno/uniku')
console.log(repo.markdown, repo.canonicalUrl, repo.readme?.sourceUrl)

// Optionally use the caller's GitHub token.
const authenticated = await extractGitHub('https://github.com/jkomyno/esmwell', {
  env: { GH_TOKEN: process.env.GH_TOKEN },
})
```

Pass a public repository root URL. Ritaglio reads the repository metadata and the README at the default branch's current commit.

Fields you'll use:

- `repository`, `canonicalUrl`, `description`, `topics`, `stars`, `defaultBranch`, and `commit`, the current commit SHA.
- `markdown`: the repository name, description, and README.
- `readme`: `path`, `markdown`, `sourceUrl` to cite the file at that commit, `links`, and `images`.
- `links`: unique HTTP(S) hyperlink destinations in the README.

Use `canonicalUrl` for a search result and `readme.sourceUrl` for a citation.

Options: `env`, `fetch`, `signal`, and `timeoutMs`.

<details>
<summary>Details</summary>

- Requests are anonymous by default. Ritaglio reads `GH_TOKEN` only from the `env` object you pass.
- Relative links and images resolve from the README's directory within that revision.
- A repository with commits and no README returns metadata and `readme: undefined`.
- An empty repository throws `GitHubError` with code `empty_repository`.

</details>

## Hugging Face models and datasets

```ts
import { extractHuggingFace } from 'ritaglio/huggingface'

const encoder = await extractHuggingFace('https://huggingface.co/jkomyno/minilmv2-l6-h384-ner-en-it-q8', {
  env: { HF_TOKEN: process.env.HF_TOKEN },
})

if (encoder.kind === 'model') {
  console.log(encoder.model.architectures, encoder.model.quantization, encoder.model.variants)
}

const corpus = await extractHuggingFace('https://huggingface.co/datasets/HuggingFaceFW/fineweb')
if (corpus.kind === 'dataset') {
  console.log(corpus.dataset.configurations, corpus.revisionBytes, corpus.card?.sourceUrl)
}
```

Pass a public model or dataset root URL. Ritaglio resolves the current revision, or the `revision` you pass (a branch, tag, or commit). It then reads the card, the model configuration when available, and the root tree size at the resolved SHA. It reads metadata without downloading dataset shards or model weights.

Fields you'll use:

- `kind`: `'model'` or `'dataset'`. Check it before reading `model` or `dataset`.
- `id`, `canonicalUrl`, `commit`, `revisionUrl`, `tags`, `languages`, and `licenses`. `likes`, `downloads`, and `gated` appear when the Hub reports them.
- `markdown`: searchable metadata and the card body.
- `card.markdown`: the card body as the author wrote it, with relative references intact. `card.sourceUrl` links to the original file.
- `cardData`: the Hub's parsed front matter, returned verbatim with the author's keys.
- `model.config`: the model's configuration, returned verbatim, when the repository has one.
- `model.architectures`, `model.modelType`, `model.contextLength`, and `model.quantization` (`method`, `algorithm`, and quantization `tags`).

`cardData` and `model.config` keep the keys their authors wrote. Every other field uses camelCase.

| Field                    | What it measures                                                                                                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `revisionBytes`          | Total file size in bytes at the pinned revision, including all formats and variants.                                                                                                                   |
| `usedStorageBytes`       | Storage usage reported by the Hub for the repository as a whole.                                                                                                                                       |
| `model.variants`         | Weight-format files, grouped by shard filename where applicable, with pinned file URLs, byte counts, and GGUF quantization labels when present in filenames. A variant's bytes cover its listed files. |
| `model.parameters`       | Parameter counts reported by the Hub's Safetensors or GGUF metadata, including the Safetensors breakdown by dtype when available. Missing counts stay absent.                                          |
| `model.baseModels`       | Upstream models and relationships declared by the card or Hub tags, such as `finetune` and `quantized`.                                                                                                |
| `dataset.configurations` | Named configurations and splits declared by the dataset card.                                                                                                                                          |

Options: `revision`, `env`, `fetch`, `signal`, and `timeoutMs`.

<details>
<summary>Details</summary>

- Requests are anonymous unless you pass `env.HF_TOKEN`. For a public gated repository, metadata stays available when access to individual files is restricted.
- For mixed-precision models, `model.parameters.knownByDtype` gives typed counts such as `F16` (FP16), `BF16`, and `I8`. Each count is optional. `byDtype` keeps every valid count under the Hub's original spelling, including newly introduced dtypes.
- A GGUF variant's `quantization` keeps the label found in its filename. Its optional `encoding` gives the recognized file encoding, so `UD-Q8_K_XL` becomes `Q8_K_XL`. These are filename hints. Ritaglio does not inspect tensor headers.
- `model.quantization.method` and `model.quantization.algorithm` keep the publisher's values.
- `isSafetensorsDtype(value)` and `isGgufFileEncoding(value)` narrow an unknown value to its TypeScript literal union. The same subpath exports `safetensorsDtypeSchema` and `ggufFileEncodingSchema` as plain JSON Schema enums. If your application already uses Zod, `z.enum(safetensorsDtypeSchema.enum)` creates a typed validator. Ritaglio itself extracts with its own type guards.

</details>

## Agent skill

Ritaglio ships an [Agent Skills](https://agentskills.io/specification) skill that teaches coding agents which import reads a URL, which fields to use, and how to handle each error code. Install it from GitHub:

```sh
npx skills add jkomyno/ritaglio --skill ritaglio
```

The skill also ships inside the npm package at `skills/ritaglio`, so tools that read skills from `node_modules` pick up the version matching your installed Ritaglio.

## Requests and errors

Every source reads the network with the same rules:

- Requests send the `User-Agent` `ritaglio (+https://github.com/jkomyno/ritaglio)` and omit ambient credentials.
- One `timeoutMs` deadline covers the whole extraction, across every request it makes. The default is 20000 ms.
- Article requests carry no credentials and follow redirects to any origin. Every other source follows up to three redirects within the provider's origin.
- Each source caps the size of a downloaded document: 2 MiB for X and Reddit, 8 MiB for articles and GitHub, 12 MiB for Hugging Face, and 16 MiB for arXiv. Ritaglio rejects an oversized `Content-Length` before reading and stops reading when a response exceeds the limit.
- Media files stay on the source CDN. Ritaglio returns their URLs without downloading or archiving them.

Failures throw a subclass of `RitaglioError` from `ritaglio/errors`: `ArticleError`, `ArxivError`, `GitHubError`, `HuggingFaceError`, `RedditError`, or `XError`. Each error carries:

- `code`, from the table below.
- `moduleName`, the subpath that threw it, such as `'ritaglio/github'`.
- `status`, the upstream HTTP status when a response caused the failure.

Aborting through `signal` rethrows the signal's reason instead.

| Code                  | Meaning                                                                                               |
| --------------------- | ----------------------------------------------------------------------------------------------------- |
| `invalid_url`         | The source does not accept this URL. Thrown before any request.                                       |
| `unavailable`         | The document does not exist, was removed, or is not public. X also reports HTTP 401 and 403 this way. |
| `access_denied`       | The provider refused the request with HTTP 401 or 403.                                                |
| `rate_limited`        | The provider asked the caller to slow down. GitHub also reports a rate-limited HTTP 403 this way.     |
| `timeout`             | The extraction exceeded `timeoutMs`.                                                                  |
| `response_too_large`  | A response exceeded the source's size limit.                                                          |
| `invalid_document`    | A successful response was not the expected document, or it contained malformed JSON.                  |
| `upstream_failure`    | Any other HTTP failure, a redirect Ritaglio does not follow, or a network error.                      |
| `empty_repository`    | GitHub only. The repository has no commits.                                                           |
| `unsupported_content` | X only. The post has no content Ritaglio can render.                                                  |

Each subpath exports its closed list of codes: `ARTICLE_ERROR_CODES`, `ARXIV_ERROR_CODES`, `GITHUB_ERROR_CODES`, `HUGGINGFACE_ERROR_CODES`, `REDDIT_ERROR_CODES`, and `X_ERROR_CODES`. `EXTRACTION_ERROR_CODES` lists the codes every source shares.

`isRitaglioError` checks the shape rather than the class, so it also recognizes an error from a duplicate copy of the package:

```ts
import { isRitaglioError } from 'ritaglio/errors'
import { extractGitHub } from 'ritaglio/github'

try {
  await extractGitHub('https://github.com/jkomyno/ritaglio')
} catch (error) {
  if (isRitaglioError(error) && error.code === 'rate_limited') {
    // Retry later.
  }

  throw error
}
```

## Run locally

Ritaglio pins its tools with mise: Bun 1.4.5 installs dependencies and runs the tests, and Node.js 24.11.0 runs the build.

```sh
mise install
bun install --frozen-lockfile
bun run build
cd packages/ritaglio && node --input-type=module -e "import { extractX } from 'ritaglio/x'; console.log((await extractX('https://x.com/composio/status/2125633766869913685')).markdown)"
```

- `bun run test` runs the deterministic Bun tests.
- `bun run test:node` runs the build on Node.js after `bun run build`.
- `bun run test:live` runs live checks: seven X examples, five arXiv papers, two GitHub repositories, five Hugging Face repositories, 25 web URLs, and three Reddit posts through Arctic Shift. When `REDDIT_ACCESS_TOKEN` is set, the same Reddit checks also run against the official API.

Live checks fetch from FxEmbed, arXiv, GitHub, Hugging Face, Arctic Shift, and the article publishers. [RELEASING.md](RELEASING.md) describes how a release reaches npm.

## License

[MIT](LICENSE)
