# Ritaglio

Extract public web articles, X and Reddit posts, arXiv papers, GitHub READMEs, and Hugging Face model and dataset cards as Markdown through separate ESM imports.

## Web articles

```ts
import { extractArticle } from 'ritaglio/article'

const article = await extractArticle('https://research.google/blog/supercharging-transformer-residual-connections/')
console.log(article.title, article.markdown, article.links, article.images)
```

Pass the URL of a public HTML article. Markdown keeps headings, code blocks, links, images, captions, lists, tables, and available TeX annotations in reading order. Links and images resolve against the page's URL or its HTML base URL. Labeled inline SVG diagrams link back to the source figure and retain descriptions and publisher-supplied chart readings. Markdown preserves labeled tab content, FAQ answers, and paired footnotes. The extractor reads the publisher's HTML and works without a browser or JavaScript execution.

The result includes `authors` in publisher order and optional `publishedAt`, `language`, `description`, and `thumbnailUrl` from the page. An empty author list means the extractor found no declared authors. Publication dates retain the precision supplied by the publisher.

The default `feed: 'auto'` tries an advertised RSS or Atom feed when the extracted body is shorter than 320 Markdown characters. Use `feed: 'prefer'` to check the feed first after discovery, or `feed: 'off'` for page-only extraction. The entry URL must match the requested, redirected, or canonical article URL. RSS full content and embedded Atom HTML/XHTML are eligible. A summary-only entry falls back to the page. The result reports `source` (`'page'` or `'feed'`) and the discovered `feedUrl` when present.

Options include an injectable `fetch`, an `AbortSignal`, and a total `timeoutMs` (default 20000). Each downloaded document has an 8 MiB limit. Failures throw an `ArticleError` with a [shared error code](#requests-and-errors). An HTTP 403 produces `access_denied` with `status: 403`. A successful PDF response produces `invalid_document`.

To identify your own server-side fetcher to a publisher, pass a `fetch` function that replaces the default `User-Agent` and preserves the other request headers and the abort signal.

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

## Reddit posts

```ts
import { extractReddit } from 'ritaglio/reddit'

const post = await extractReddit('https://redd.it/1y6f4ms')
console.log(post.title, post.author, post.body)
```

Pass a Reddit submission permalink or a `redd.it` post link. The result contains the title, author, subreddit, canonical discussion URL, and the post's original Markdown in `body`. When available, `description` contains the first rendered paragraph as plain text, `thumbnailUrl` links to the post thumbnail, and `publishedAt` gives the UTC publication time. Link posts also expose `destinationUrl`. Extraction reads only the submission.

URL-only calls use the free Arctic Shift archive. Passing an approved read token in `env.REDDIT_ACCESS_TOKEN` selects Reddit's API. The result records the provider in `source` for provenance. Archive snapshots can lag edits and removals. [Arctic Shift ID lookup](https://github.com/ArthurHeitmann/arctic_shift/blob/master/api/README.md#id-lookup) · [Reddit Data API guide](https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki)

## X posts, articles, and threads

Extract a public X post, article, or same-author thread as Markdown. Images link directly to the image file. Videos include a direct video link and a poster when one is available. Article illustrations stay alongside their paragraphs, and quoted posts retain attribution and media.

```ts
import { extractX } from 'ritaglio/x'

const { markdown, posts, thread } = await extractX('https://x.com/composio/status/2125633766869913685')
console.log(markdown)
console.log(posts.map((post) => post.canonicalUrl))
```

Pass the root post's URL to retrieve a thread. Ritaglio follows parent links through posts with the same author ID. Each post appears once, with its own source link. Each result in `posts` includes normalized blocks, media URLs, and any warnings about unsupported content. For X articles, use the URL of the post that published the article. A standalone article ID can differ from its publishing post ID.

`thread` is `'returned'` when the provider supplied a thread list, or `'unavailable'` when only the focal post could be established. FxEmbed can return a partial list. Use `{ mode: 'post' }` to fetch only the linked post and receive `'not_requested'`. The library also accepts an `AbortSignal`, a total `timeoutMs` (default 20000), and an injectable `fetch`. Failures throw `XError` with a [shared error code](#requests-and-errors), or `unsupported_content` for a post with nothing to render. [Provider behavior and reproducible query](docs/x-provider.md)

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

Abstract, HTML, and PDF URLs resolve to the same paper. An explicit version stays pinned. An unversioned URL resolves to the version advertised by arXiv. Each result includes a versioned abstract URL and PDF URL, title, authors, and abstract.

When arXiv offers HTML, the adapter uses `htmlparser2` to extract the article. Markdown keeps inline and display equations with the surrounding prose, resolves links and figure URLs, and omits site navigation. Each formula also has its original MathML, available TeX, and a source URL pointing to the equation or its containing section when arXiv supplies an ID. The `links` array contains the article’s unique hyperlink destinations.

Use a math-aware Markdown reader for the whole paper. For a single equation, pass `formula.markdownTex` to `katex.renderToString` with `{ displayMode: formula.display }`. Ritaglio keeps the original author notation in `formula.tex`. For paper-defined commands such as `\lfp`, it reads the operator’s letters, style, and scripts from arXiv’s presentation MathML. If it cannot convert a presentation and the source uses unsupported commands, Markdown links to the original equation and `markdownTex` is absent. KaTeX runs only in Ritaglio’s tests.

When arXiv offers only PDF, or its advertised HTML returns 404 or 410, `format` is `'abstract'`. The adapter returns abstract Markdown and a `pdfUrl` for a backend PDF processor. Abstract-only Markdown keeps unrecognized TeX commands in code spans. Requests only retrieve HTML. Network failures, rate limits, and malformed paper pages throw `ArxivError` with a [shared error code](#requests-and-errors). Options include `fetch`, `signal`, and a total `timeoutMs` (default 20000).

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

Pass a public repository root URL. The result includes its description, topics, star count, default branch, current commit SHA, and README rendered as Markdown. Use `canonicalUrl` for the search result and `readme.sourceUrl` to cite the file at that commit. Relative links and images resolve from the README’s directory within that revision. `links` contains unique HTTP(S) hyperlink destinations and `readme.images` lists image URLs.

A repository with commits and no README returns metadata and `readme: undefined`. An empty repository raises `GitHubError` with code `empty_repository`. Requests are anonymous by default. The adapter reads `GH_TOKEN` only from the supplied `env` object and accepts an injectable `fetch`, an abort `signal`, and a total `timeoutMs` (default 20000).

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

Pass a public model or dataset root URL. The adapter resolves the current revision, or a supplied `revision` (branch, tag, or commit), then reads the card, model configuration when available, and root tree size at the resolved SHA. `markdown` includes searchable metadata and the card body. `card.markdown` preserves the author's Markdown and relative references. Use `card.sourceUrl` for the original file and `cardData` for the Hub's parsed front matter.

| Field                    | What it measures                                                                                                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `revisionBytes`          | Total file size in bytes at the pinned revision, including all formats and variants.                                                                                                                   |
| `usedStorageBytes`       | Storage usage reported by the Hub for the repository as a whole.                                                                                                                                       |
| `model.variants`         | Weight-format files, grouped by shard filename where applicable, with pinned file URLs, byte counts, and GGUF quantization labels when present in filenames. A variant's bytes cover its listed files. |
| `model.parameters`       | Parameter counts reported by the Hub's Safetensors or GGUF metadata, including the Safetensors breakdown by dtype when available. Missing counts stay absent.                                          |
| `model.baseModels`       | Upstream models and relationships declared by the card or Hub tags, such as `finetune` and `quantized`.                                                                                                |
| `dataset.configurations` | Named configurations and splits declared by the dataset card. Extraction reads metadata without downloading dataset shards or model weights.                                                           |

For mixed-precision models, `model.parameters.knownByDtype` gives typed counts such as `F16` (FP16), `BF16`, and `I8`. Each count is optional. `byDtype` keeps every valid count under the Hub's original spelling, including newly introduced dtypes.

A GGUF variant's `quantization` preserves the label found in its filename. Its optional `encoding` gives the recognized file encoding. For example, `UD-Q8_K_XL` becomes `Q8_K_XL`. These are filename hints. The extractor does not inspect tensor headers. Model configuration fields such as `quantization.method` and `quantization.algorithm` keep the publisher's values.

Use `isSafetensorsDtype(value)` or `isGgufFileEncoding(value)` to narrow an unknown value to its TypeScript literal union. The same subpath exports `safetensorsDtypeSchema` and `ggufFileEncodingSchema` as plain JSON Schema enums. If your application already uses Zod, `z.enum(safetensorsDtypeSchema.enum)` creates a typed validator. Ritaglio performs extraction using its own type guards.

Requests are anonymous unless the caller supplies `env.HF_TOKEN`. For a public gated repository, metadata remains available when access to individual files is restricted. The adapter accepts `fetch`, `signal`, and `timeoutMs` (default 20000). Failures throw `HuggingFaceError` with a [shared error code](#requests-and-errors).

## Requests and errors

Every source reads with the same rules. Requests send the `User-Agent` `ritaglio (+https://github.com/jkomyno/ritaglio)`, omit ambient credentials, and share one `timeoutMs` deadline for the whole extraction (default 20000). Sources that send a token follow redirects only within the provider's origin. Each source caps the size of a downloaded document and stops reading when a response exceeds it.

Failures throw a subclass of `RitaglioError` from `ritaglio/errors`: `ArticleError`, `ArxivError`, `GitHubError`, `HuggingFaceError`, `RedditError`, or `XError`. Each error carries a `code`, the `moduleName` of the subpath that threw it, and the upstream HTTP `status` when a response caused the failure. Aborting through `signal` rethrows the signal's reason instead.

| Code                  | Meaning                                                                                               |
| --------------------- | ----------------------------------------------------------------------------------------------------- |
| `invalid_url`         | The source does not accept this URL. Thrown before any request.                                       |
| `unavailable`         | The document does not exist, was removed, or is not public. X also reports HTTP 401 and 403 this way. |
| `access_denied`       | The provider refused the request with HTTP 401 or 403.                                                |
| `rate_limited`        | The provider asked the caller to slow down.                                                           |
| `timeout`             | The extraction exceeded `timeoutMs`.                                                                  |
| `response_too_large`  | A response exceeded the source's size limit.                                                          |
| `invalid_document`    | A successful response was not the expected document, or it contained malformed JSON.                  |
| `upstream_failure`    | Any other HTTP failure, a redirect to another origin, or a network error.                             |
| `empty_repository`    | GitHub only. The repository has no commits.                                                           |
| `unsupported_content` | X only. The post has no content Ritaglio can render.                                                  |

Each subpath exports its closed list (`ARTICLE_ERROR_CODES`, `ARXIV_ERROR_CODES`, `GITHUB_ERROR_CODES`, `HUGGINGFACE_ERROR_CODES`, `REDDIT_ERROR_CODES`, `X_ERROR_CODES`), and `EXTRACTION_ERROR_CODES` lists the codes every source shares. `isRitaglioError` checks the shape rather than the class, so it also recognizes an error from a duplicate copy of the package.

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

```sh
mise install
mise exec -- pnpm install --frozen-lockfile
mise exec -- pnpm build
mise exec -- pnpm --filter ritaglio exec node --input-type=module -e "import { extractX } from 'ritaglio/x'; console.log((await extractX('https://x.com/composio/status/2125633766869913685')).markdown)"
```

Run `pnpm test` for deterministic Bun tests and `pnpm test:live` for seven X examples, five arXiv papers, two GitHub repositories, five Hugging Face repositories, 25 web URLs, and three Reddit posts via Arctic Shift. The same Reddit checks also run against the official API when `REDDIT_ACCESS_TOKEN` is supplied. Live checks fetch from FxEmbed, arXiv, GitHub, Hugging Face, and the article publishers. Media files stay on the source CDN. Ritaglio returns their URLs without downloading or archiving them.
