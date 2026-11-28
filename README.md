# Ritaglio

Extract a public X post, article, or same-author thread as Markdown. Images link directly to the image file. Videos include a direct video link and a poster when one is available. Article illustrations stay alongside their paragraphs, and quoted posts retain attribution and media.

```ts
import { extractX } from 'ritaglio/x'

const { markdown, posts, thread } = await extractX('https://x.com/composio/status/2125633766869913685')
console.log(markdown)
console.log(posts.map((post) => post.canonicalUrl))
```

Pass the root post's URL to retrieve a thread. Ritaglio follows parent links through posts with the same author ID. Each post appears once, with its own source link. Each result in `posts` includes normalized blocks, media URLs, and any warnings about unsupported content. For X articles, use the URL of the post that published the article. A standalone article ID can differ from its publishing post ID.

`thread` is `'returned'` when the provider supplied a thread list, or `'unavailable'` when only the focal post could be established. FxEmbed can return a partial list. Use `{ mode: 'post' }` to fetch only the linked post and receive `'not_requested'`. The library also accepts an `AbortSignal`, a request timeout in milliseconds (`timeoutMs`, default 5000), and an injectable `fetch`. Failures throw `XToMarkdownError` with a machine-readable `code`. [Provider behavior and reproducible query](docs/x-provider.md)

## Run locally

```sh
mise install
mise exec -- pnpm install --frozen-lockfile
mise exec -- pnpm build
mise exec -- pnpm --filter ritaglio exec node --input-type=module -e "import { extractX } from 'ritaglio/x'; console.log((await extractX('https://x.com/composio/status/2125633766869913685')).markdown)"
```

Run `pnpm test` for deterministic Bun tests and `pnpm test:live` for seven public examples. Live requests use FxEmbed and require no X credentials. Media files stay on the source CDN. Ritaglio returns their URLs without downloading or archiving them.
