# Releasing Ritaglio

Changesets manages the version and changelog for the `ritaglio` package. GitHub Actions publishes through npm trusted publishing. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers)

## Record a change

1. Run `bun run changeset` at the repository root.
2. Select `ritaglio` and choose patch, minor, or major. A breaking change to any subpath is a breaking change to the package.
3. Write a one-line summary that opens with the subpath it changes, such as `ritaglio/x: follow quoted threads`. It becomes the changelog entry.
4. Commit the generated file in `.changeset/`.

## Publish a release

The Release workflow in `.github/workflows/release.yaml` uses Changesets.

- Pushing changesets to `main` opens or updates a version pull request with the version bump and changelog.
- Merging that pull request builds the package and runs `changeset publish` through trusted publishing.

CI publishes installable pull request previews through pkg.pr.new. [pkg.pr.new](https://pkg.pr.new)

## npm trusted publisher

The npm package `ritaglio` trusts the GitHub Actions workflow `release.yaml` in `jkomyno/ritaglio` with permission to publish. The job requests an OIDC token with `id-token: write`. npm uses that token for publication and attaches provenance to the release.

To inspect the registry configuration, run `npx npm@11 trust list ritaglio`. A newly registered publisher must complete its first successful OIDC publish within two days. [npm trusted publisher configuration expiry](https://docs.npmjs.com/trusted-publishers/#trusted-publisher-configuration-expiry)
