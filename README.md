# Ritaglio

Ritaglio is a TypeScript library that turns a public URL into Markdown and typed metadata. It reads web articles, X posts and threads, Reddit posts, YouTube videos with their transcripts, arXiv papers, GitHub repositories, and Hugging Face model and dataset cards.

```sh
npm install ritaglio
```

```ts
import { extract } from 'ritaglio'

const doc = await extract('https://github.com/jkomyno/ritaglio')

console.log(doc.source, doc.title, doc.citationUrl)
console.log(doc.markdown)
```

The package README, [packages/ritaglio/README.md](packages/ritaglio/README.md), is the user guide, and npm shows the same page. It covers the result fields, how `extract` picks a source, options, error codes and what to do for each, a wrapper for agent tools, how to guard untrusted URLs, and each source.

## Repository layout

| Path                                                                     | Contents                                                                                 |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| [`packages/ritaglio`](packages/ritaglio)                                 | The `ritaglio` npm package: `src/` has one directory per source, `__tests__/` the tests. |
| [`packages/ritaglio/skills/ritaglio`](packages/ritaglio/skills/ritaglio) | The agent skill that ships in the package, for agents that use Ritaglio.                 |
| [`.agents/skills`](.agents/skills)                                       | Skills for agents that change Ritaglio itself.                                           |
| [`docs/x-provider.md`](docs/x-provider.md)                               | How FxEmbed returns X threads, with a query you can rerun.                               |
| [`.changeset`](.changeset)                                               | Pending changelog entries.                                                               |

## Develop

Ritaglio pins its tools with mise: Bun 1.4.5 installs dependencies and runs the tests, and Node.js 24.11.0 is the runtime the package supports.

```sh
mise install
bun install --frozen-lockfile
```

Run these from the repository root before you push:

| Command                 | Checks                                                                              |
| ----------------------- | ----------------------------------------------------------------------------------- |
| `bun run lint:ci`       | Formatting with oxfmt and lint rules with oxlint. `bun run lint` fixes what it can. |
| `bun run typecheck`     | The sources and the tests with `tsc`.                                               |
| `bun run test`          | The deterministic Bun tests. They inject `fetch` and never use the network.         |
| `bun run build`         | Builds `packages/ritaglio/build` with tsdown.                                       |
| `bun run check:exports` | The packed exports with `attw`.                                                     |
| `bun run test:node`     | The build on Node.js. Run it after `bun run build`.                                 |

`bun run test:live` calls the real providers: FxEmbed, YouTube, arXiv, GitHub, Hugging Face, Arctic Shift, and article publishers. When `REDDIT_ACCESS_TOKEN` is set, the Reddit checks also run against Reddit's API. Run it only when you mean to.

To try the build by hand:

```sh
bun run build
cd packages/ritaglio
node --input-type=module -e "import { extract } from 'ritaglio'; console.log((await extract('https://x.com/composio/status/2125633766869913685')).markdown)"
```

The project rules for people and coding agents are in [AGENTS.md](AGENTS.md). [RELEASING.md](RELEASING.md) describes how a release reaches npm.

## License

[MIT](LICENSE)
