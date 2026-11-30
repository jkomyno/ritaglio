# Ritaglio

Use Bun workspaces and the tool versions pinned in mise: Bun 1.4.5 installs dependencies and runs tests, and Node.js 24.11.0 is the runtime `engines` declares. Ship ESM only. Expose a source through one package subpath. The root `ritaglio` entry only classifies URLs and lazy-imports a source; it never fetches or parses. Keep fetching, provider wire formats, normalization, and Markdown rendering private to its module. Callers should only need a URL and extraction options.

Run tests with Bun and import assertions from `bun:test`. Exercise the public subpath with deterministic fixtures and an injected fetch. Keep live checks explicit. Run `bun run lint:ci`, `bun run typecheck`, `bun run test`, `bun run build`, `bun run check:exports`, and `bun run test:node` before pushing.

Use single quotes, omit semicolons, and keep the statement spacing enforced by oxlint. Give extraction failures a typed error code so callers can branch on them. Throw the source's `RitaglioError` subclass with a code from its `*_ERROR_CODES` list, and add a source-specific code only for a failure no other source can report. Read the network only through `runExtraction` in `src/internal/request.ts`, so deadlines, redirects, size limits and status codes behave the same in every source. Parse provider JSON with `parseJson` from `src/internal/json.ts` and read its keys in camelCase; declare a value keyed by data (dtype labels, split names) in `maps`, and a document returned to callers verbatim in `documents`.

Use the local TypeScript and testing skills under [.agents/skills](.agents/skills/AGENTS.md). Keep hooks, Changesets, package metadata and the distributable skill in `packages/ritaglio/skills` aligned with the public API.

Write plans, research notes, provider surveys, and other working documents under `.notes/`, which Git ignores. Anything worth keeping becomes a test, code, or an entry in a README.
