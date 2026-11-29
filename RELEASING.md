# Releasing Ritaglio

Changesets manages the version and changelog for the `ritaglio` package. After the first release, GitHub Actions publishes through npm trusted publishing. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers)

## Record a change

1. Run `bun run changeset` at the repository root.
2. Select `ritaglio` and choose patch, minor, or major. A breaking change to any subpath is a breaking change to the package.
3. Write a one-line summary that opens with the subpath it changes, such as `ritaglio/x: follow quoted threads`. It becomes the changelog entry.
4. Commit the generated file in `.changeset/`.

## Release after setup

After you enable the Release workflow in `.github/workflows/release.yaml`, it handles versioning and publishing.

- Pushing changesets to `main` opens or updates a version pull request with the version bump and changelog.
- Merging that pull request builds the package and runs `changeset publish` through trusted publishing.

CI publishes installable pull request previews through pkg.pr.new. [pkg.pr.new](https://pkg.pr.new)

## Publish the first version

npm requires an existing package before you can configure a trusted publisher. Publish the first version manually, then enable the Release workflow.

1. Check that `packages/ritaglio/package.json` has version `0.1.0` for the first release. The version pull request generates the changelog for later releases.
2. Make sure the repository is public. npm generates provenance only for a public source repository.
3. From a clean `main` checkout, run `mise install` and `bun install --frozen-lockfile`. Run all six checks from the repository README. [Pre-push checks](README.md#develop)
4. Run `npm login` with an account that has two-factor authentication enabled.
5. Review the tarball with `npm pack --dry-run` in `packages/ritaglio`. The package's `prepack` script runs `bun run build` before npm packs the files.
6. Publish from `packages/ritaglio` with `npm publish --provenance=false`. The flag overrides `publishConfig` because a local publish lacks the CI OIDC token. Use the direct npm command for this step because `bun run release` does not pass that flag.
7. Tag the release with `bunx changeset tag`, which creates `ritaglio@0.1.0`, and push the tag with `git push origin ritaglio@0.1.0`.
8. Confirm the publication with `npm view ritaglio version`.
9. Configure the trusted publisher with an account that has two-factor authentication. Node.js 24.11.0 ships npm 11.6.1. Use `npx npm@latest` to meet the npm 11.15 requirement for `npm trust`. The `--allow-publish` flag lets the workflow publish the package.

   ```sh
   npx npm@latest trust github ritaglio --repository jkomyno/ritaglio --file release.yaml --allow-publish
   ```

10. Run `npm logout`.
11. In `.github/workflows/release.yaml`, remove the `if: false` guard and uncomment the Changesets step. The workflow runs `bun run release` to build and publish. Its `id-token` permission lets npm sign provenance. The bundled npm 11.6.1 meets the npm 11.5.1 minimum for trusted publishing.
