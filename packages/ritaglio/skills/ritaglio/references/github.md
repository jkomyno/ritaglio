# `ritaglio/github`

`extractGitHub(url, options)` reads a public repository's metadata and languages, and its README and license files at the default branch's current commit. `extractGitHubWorkItem(url, options)` reads a public issue or pull request. `extract` routes both kinds of URLs to GitHub.

Repository results include `repository` (`owner/name`), `description`, `defaultBranch`, `topics`, `stars`, and `commit`. The repository name is also the `title`. When the repository has a README, `readme` contains its `path`, `sourceUrl`, and `markdown`.

- `licenses` lists up to five license files from the root directory, each with `path`, `sourceUrl`, and `text`. `licenseId` is the SPDX identifier GitHub detects, such as `MIT`, and is absent when it recognizes none. `markdown` does not include the license text.
- `languages` lists `name`, `bytes`, and `percentage`, largest first.

Ritaglio reads `env.GH_TOKEN` first and falls back to `env.GITHUB_TOKEN`.

- `citationUrl` is `readme.sourceUrl`, pinned to `commit`, or the tree at `commit` when there is no README. `canonicalUrl` is the repository page.
- `links` and `images` come from the README.
- A repository without commits throws `emptyRepository`.
- An extraction makes three requests to `api.github.com`, or four when GitHub has to find or render the README. Files come from `raw.githubusercontent.com`, which does not count against the rate limit. Set `languages: false` to save an API request, or `licenses: false` to skip the license files. With `extract`, pass them under `github`.
- Anonymous requests share GitHub's low rate limit. On `rateLimited`, pass a token in `env`, or wait `retryAfterMs`.

Issue and pull request results have `repository`, `number`, `author`, and `state`. Check `kind` for `'issue'` or `'pullRequest'` when using `extract`. A fragment such as `#issuecomment-123` or `#discussion_r123` selects one comment. Ritaglio returns its body in `comment.markdown` and includes it in the document. Cite the comment with `citationUrl`. A missing or mismatched comment throws `unavailable`.
