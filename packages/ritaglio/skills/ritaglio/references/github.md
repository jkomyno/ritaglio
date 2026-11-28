# `ritaglio/github`

`extractGitHub(url, options)` reads a public repository's metadata and its README at the default branch's current commit.

Fields: `repository`, `canonicalUrl`, `description`, `topics`, `stars`, `defaultBranch`, `commit`, `markdown`, `readme` (`path`, `markdown`, `sourceUrl`, `links`, `images`), and `links`.

Options: `env` (`GH_TOKEN`), `fetch`, `signal`, `timeoutMs`.

- Cite `readme.sourceUrl`, which is pinned to `commit`. Use `canonicalUrl` for the repository itself.
- A repository without a README returns `readme: undefined`. A repository without commits throws `empty_repository`.
- Anonymous requests share GitHub's low rate limit. Pass `env.GH_TOKEN` when you see `rate_limited`.
