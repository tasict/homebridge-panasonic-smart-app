# Releasing

Pushing a version tag releases it: the [Release workflow](.github/workflows/npm-publish.yml) checks
the version, lints and builds the plugin, publishes it to npm and creates the GitHub release.

## Release a version

1. In `CHANGELOG.md`, give the new version a section: `## [2.3.0] - 2027-01-31`. Its text becomes the
   GitHub release.
2. Rewrite `RELEASE_NOTES.md` for the version, starting with `# v2.3.0`.
3. Commit both, on `master`.
4. Set the version. This checks steps 1 and 2, then commits and tags the version:

   ```sh
   npm version 2.3.0
   ```

5. Push the commits and the tag:

   ```sh
   git push --follow-tags
   ```

Follow the run under [Actions](https://github.com/tasict/homebridge-panasonic-smart-app/actions).

For a beta, use a version such as `2.3.0-beta.1`. It is published under npm's `beta` tag and marked as
a prerelease on GitHub, so nobody is updated to it by default.

## If a run fails

Nothing is published until all checks have passed, and a step that has already been done is skipped,
so it is always safe to choose *Re-run failed jobs*.

- **The version, changelog or release notes don't match:** delete the tag
  (`git push --delete origin v2.3.0` and `git tag -d v2.3.0`), fix the files, and tag again.
- **`ENEEDAUTH` or `E404` while publishing:** npm doesn't trust the workflow; see below. Then re-run
  the failed jobs.

## One-time setup

The workflow signs in to npm with [Trusted Publishing](https://docs.npmjs.com/trusted-publishers), so
the repository needs no npm token or other secret. On npmjs.com, open the package's *Settings*, and
under *Trusted publishing* add GitHub Actions with:

| Field | Value |
| --- | --- |
| Organization or user | `tasict` |
| Repository | `homebridge-panasonic-smart-app` |
| Workflow filename | `npm-publish.yml` |
| Environment name | *(empty)* |
| Allowed actions | `npm publish` |

A new entry expires if nothing is published with it within two days. If the workflow file is renamed,
add it again under the new name.
