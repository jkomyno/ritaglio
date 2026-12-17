# `ritaglio/github`

`extractGitHub(url, options)` reads a public repository's metadata and languages, and its README and license file at the default branch's current commit. `extractGitHubWorkItem(url, options)` reads a public issue or pull request. `extract` routes both kinds of URLs to GitHub.

Repository results include `repository` (`owner/name`), `description`, `defaultBranch`, `topics`, `stars`, and `commit`. The repository name is also the `title`. When the repository has a README, `readme` contains its `path`, `sourceUrl`, and `markdown`.

- `license` is the license file GitHub detects under any usual name: `path`, `sourceUrl`, `text`, and `spdxId` when GitHub recognizes the license. It is absent when there is no license file. `markdown` does not include the license text.
- `languages` lists `name`, `bytes`, and `percentage`, largest first.

Ritaglio reads `env.GH_TOKEN` first and falls back to `env.GITHUB_TOKEN`.

- `citationUrl` is `readme.sourceUrl`, pinned to `commit`, or the tree at `commit` when there is no README. `canonicalUrl` is the repository page.
- `links` and `images` come from the README.
- A repository without commits throws `emptyRepository`.
- An extraction makes up to five requests. Set `license: false` or `languages: false` to skip one. With `extract`, pass them under `github`.
- Anonymous requests share GitHub's low rate limit. On `rateLimited`, pass a token in `env`, or wait `retryAfterMs`.

Issue and pull request results have `repository`, `number`, `author`, and `state`. Check `kind` for `'issue'` or `'pullRequest'` when using `extract`. A fragment such as `#issuecomment-123` or `#discussion_r123` selects one comment. Ritaglio returns its body in `comment.markdown` and includes it in the document. Cite the comment with `citationUrl`. A missing or mismatched comment throws `unavailable`.
