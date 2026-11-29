# Releasing

Bump the version in `package.json`: `npm version prerelease --preid next` for a `-next` build, or `npm version minor` (or `major`/`patch`) for a stable release. This creates a commit and a tag `vX.Y.Z`.

Push the tag: `git push origin vX.Y.Z`. The `publish.yml` workflow runs on that push and publishes to npm under the `next` dist-tag with provenance.

Once you've verified the published version works, move the `latest` dist-tag by hand: `npm dist-tag add bmad-method@X.Y.Z latest`.

After promoting `latest` to `7.x`, `npx bmad-method@6` continues resolving to the latest `6.x` release (`6.12.4`+). Optionally add a `v6` dist-tag if desired: `npm dist-tag add bmad-method@6.12.4 v6`.

The npm trusted publisher for this package must point at `bmad-code-org/bmad-installer`; if it points anywhere else, `npm publish --provenance` in the workflow fails.

To move to a newer skills CLI, set the exact version in `package.json` (no `^`), run `npm install`, then `npm run agents` to regenerate `agents.json`. Commit both together; `npm test` fails while they disagree.
