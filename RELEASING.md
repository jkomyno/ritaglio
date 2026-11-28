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

1. Decide what the first changelog says. `changeset publish` publishes the version already in `packages/ritaglio/package.json` (`0.1.0`) and leaves pending changesets for the next version pull request. Delete the pre-release changesets in `.changeset/` first if they should not reappear as the `0.2.0` changelog.
2. Make sure the repository is public. npm generates provenance only for a public source repository.
3. From a clean `main` checkout, run `mise install`, `bun install --frozen-lockfile`, and `npm login`.
4. Run `bun run release`. It builds the package and runs `changeset publish`.
5. Confirm the publication with `npm view ritaglio version`.
6. Configure the trusted publisher. It needs npm 11.10 or later and two-factor authentication on the account:

   ```sh
   npm trust github ritaglio --repository jkomyno/ritaglio --file release.yaml
   ```

7. Run `npm logout`.
8. In `.github/workflows/release.yaml`, remove the `if: false` guard and uncomment the Changesets step.
