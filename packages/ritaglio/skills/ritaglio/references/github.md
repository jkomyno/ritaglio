# `ritaglio/github`

`extractGitHub(url, options)` reads a public repository's metadata and its README at the default branch's current commit. It accepts repository root URLs only. `extract` sends other GitHub URLs, such as issues, to `ritaglio/article`.

Fields beyond the shared ones: `repository` (`owner/name`, also the `title`), `description`, `defaultBranch`, `topics`, `stars`, `commit`, and `readme` (`path`, `sourceUrl`, `markdown`; absent without a README).

Setting: none. Credentials: `env.GH_TOKEN`, then `env.GITHUB_TOKEN`.

- `citationUrl` is `readme.sourceUrl`, pinned to `commit`, or the tree at `commit` when there is no README. `canonicalUrl` is the repository page.
- `links` and `images` come from the README.
- A repository without commits throws `emptyRepository`.
- Anonymous requests share GitHub's low rate limit. On `rateLimited`, pass a token in `env`, or wait `retryAfterMs`.
