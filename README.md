# Ritaglio

Ritaglio is a TypeScript library that turns public URLs into Markdown and typed metadata. Pass a web article, X or Reddit post, Hacker News thread, YouTube video, arXiv paper, GitHub repository, issue or pull request, Hugging Face card, or job posting. The result includes a URL you can cite.

```sh
npm install ritaglio
```

```ts
import { extract } from 'ritaglio'

const doc = await extract('https://github.com/jkomyno/ritaglio')

console.log(doc.source, doc.title, doc.citationUrl)
console.log(doc.markdown)
```

The package README is the npm user guide. It covers supported URLs, result fields, and how to use your own schema. [Ritaglio package README](packages/ritaglio/README.md)

## Repository layout

| Path                                                                     | Contents                                           |
| ------------------------------------------------------------------------ | -------------------------------------------------- |
| [`packages/ritaglio`](packages/ritaglio)                                 | Package source and tests.                          |
| [`packages/ritaglio/skills/ritaglio`](packages/ritaglio/skills/ritaglio) | The agent skill shipped on npm.                    |
| [`.agents/skills`](.agents/skills)                                       | Skills for agents that change Ritaglio itself.     |
| [`oxlint-plugins`](oxlint-plugins)                                       | Project lint rules, such as the error-code checks. |
| [`.changeset`](.changeset)                                               | Pending changelog entries.                         |

## Develop

Mise pins Bun 1.4.5 for development and Node.js 24.11.0 for testing the published build.

```sh
mise install
bun install --frozen-lockfile
```

Run the following checks from the repository root before you push.

| Command                 | Checks                                                                              |
| ----------------------- | ----------------------------------------------------------------------------------- |
| `bun run lint:ci`       | Formatting with oxfmt and lint rules with oxlint. `bun run lint` fixes what it can. |
| `bun run typecheck`     | Type-check the source and tests with `tsc`.                                         |
| `bun run test`          | Run the offline Bun tests with injected `fetch` responses.                          |
| `bun run build`         | Builds `packages/ritaglio/build` with tsdown.                                       |
| `bun run check:exports` | The packed exports with `attw`.                                                     |
| `bun run test:node`     | The build on Node.js. Run it after `bun run build`.                                 |

`bun run test:live` makes network requests to FxEmbed, YouTube, arXiv, GitHub, Hugging Face, Arctic Shift, Hacker News via Algolia, job boards, and article publishers. The Reddit checks also call Reddit's API when you set `REDDIT_ACCESS_TOKEN`.

To read a post with the Node.js build, run these commands.

```sh
bun run build
cd packages/ritaglio
node --input-type=module -e "import { extract } from 'ritaglio'; console.log((await extract('https://x.com/composio/status/2125633766869913685')).markdown)"
```

The project rules for people and coding agents are in [AGENTS.md](AGENTS.md). [RELEASING.md](RELEASING.md) describes how a release reaches npm.

## License

[MIT](LICENSE)
