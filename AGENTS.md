# Ritaglio

Use pnpm workspaces and the tool versions pinned in mise. Ship ESM only. Expose a source through one package subpath. Keep fetching, provider wire formats, normalization, and Markdown rendering private to its module. Callers should only need a URL and extraction options.

Run tests with Bun and import assertions from `bun:test`. Exercise the public subpath with deterministic fixtures and an injected fetch. Keep live checks explicit. Run `pnpm lint:ci`, `pnpm typecheck`, `pnpm test`, `pnpm build`, and `pnpm check:exports` before pushing.

Use single quotes, omit semicolons, and keep the statement spacing enforced by oxlint. Give extraction failures a typed error code so callers can branch on them.

Use the local TypeScript and testing skills under [.agents/skills](.agents/skills/AGENTS.md). Keep hooks, Changesets and package metadata aligned with the public API.
