# Releasing Ritaglio

Ritaglio publishes one package, `ritaglio`. Changesets manages its version and changelog, and npm [trusted publishing](https://docs.npmjs.com/trusted-publishers) publishes it from GitHub Actions without a long-lived token.

## Recording a change

1. Run `bun run changeset` at the repository root.
2. Select `ritaglio` and choose patch, minor, or major. A breaking change to any subpath is a breaking change to the package.
3. Write a one-line summary that opens with the subpath it changes, such as `ritaglio/x: follow quoted threads`. It becomes the changelog entry.
4. Commit the generated file in `.changeset/`.

## Ongoing release path

Once the bootstrap below is complete, the **Release** workflow in `.github/workflows/release.yaml` takes over:

- Pushing changesets to `main` opens or updates a version pull request with the version bump and changelog.
- Merging that pull request builds the package and runs `changeset publish` through trusted publishing.

Pull requests publish an installable preview through [pkg.pr.new](https://pkg.pr.new).

## One-time bootstrap

npm configures a trusted publisher only for a package that already exists, so the first publication is manual. The Release workflow stays disabled until these steps are done.

1. Check the version. `packages/ritaglio/package.json` already holds `0.1.0`, the first release. There are no pending changesets and no changelog: the changelog starts with the first change recorded after this release.
2. Make sure the repository is public. npm generates provenance only for a public source repository.
3. From a clean `main` checkout, run `mise install`, `bun install --frozen-lockfile`, and the six checks: `bun run lint:ci`, `bun run typecheck`, `bun run test`, `bun run build`, `bun run check:exports`, and `bun run test:node`.
4. Run `npm login` with an account that has two-factor authentication enabled.
5. Review the tarball with `npm pack --dry-run` in `packages/ritaglio`. The package's `prepack` script runs `bun run build`, so `npm pack` and `npm publish` never pack a stale `build/`.
6. Publish from `packages/ritaglio` with `npm publish --provenance=false`. `publishConfig` asks for provenance, which npm can only sign inside a CI provider with an OIDC token, so a publish from a laptop must turn it off on the command line. This is also why `bun run release` (`changeset publish`) cannot do the first publication: it gives `npm publish` no way to override `publishConfig`.
7. Tag the release with `bunx changeset tag`, which creates `ritaglio@0.1.0`, and push the tag with `git push origin ritaglio@0.1.0`.
8. Confirm the publication with `npm view ritaglio version`.
9. Configure the trusted publisher. `npm trust` needs npm 11.15 or later, and Node.js 24.11.0 ships npm 11.6.1, so run a current npm through `npx`. The account needs two-factor authentication, and `--allow-publish` lets the workflow run `npm publish`:

   ```sh
   npx npm@latest trust github ritaglio --repository jkomyno/ritaglio --file release.yaml --allow-publish
   ```

10. Run `npm logout`.
11. In `.github/workflows/release.yaml`, remove the `if: false` guard and uncomment the Changesets step. From then on the workflow publishes with `bun run release`, which builds the package and runs `changeset publish`, and npm signs provenance with the workflow's `id-token` permission. Trusted publishing from the workflow needs npm 11.5.1 or later, which the npm bundled with the pinned Node.js satisfies.
