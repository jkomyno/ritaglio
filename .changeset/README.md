# Changesets

This directory holds pending version bumps and changelog entries. [Changesets documentation](https://github.com/changesets/changesets)

## How to add a changeset

1. Run `bun run changeset` at the repo root.
2. Select `ritaglio`.
3. Choose patch, minor, or major.
4. Write a short summary for the changelog.
5. Commit the generated file in `.changeset/`.

## Release flow

Pushing changesets to `main` opens or updates the version pull request. Merging it builds and publishes the package to npm. [Releasing Ritaglio](../RELEASING.md)
