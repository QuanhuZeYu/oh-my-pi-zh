# Release Command

Release all packages with the specified version.

## Arguments

- `$ARGUMENTS`: The fork version (`X.Y.Z-zh.N`, e.g. `17.2.12-zh.1`) or `major`, `minor`, or `patch`

## Version Guidance

- Find the last fork release by checking the latest `vX.Y.Z-zh.N` tag and confirm it matches `packages/*/package.json` versions.
- If no version is specified, review commits since the last tag, decide major/minor/patch, then bump accordingly.
- If the user specifies `major`, `minor`, or `patch`, the script bumps from the latest fork tag, or from the current manifest before the first fork tag, and resets the fork revision to `zh.1`.

## Usage

Run the release script:

```bash
bun scripts/release.ts $ARGUMENTS
```

The script handles everything automatically:
1. Pre-flight checks (clean working dir, on main branch)
2. Updates all package.json versions
3. Regenerates bun.lock
4. Updates CHANGELOGs ([Unreleased] → [version] - date)
5. Commits and tags
6. Pushes to origin
7. Watches CI until all workflows pass

## Handling CI Failures

If CI fails, the script exits with an error. Fix the issue, then repeat until CI passes:

```bash
git commit -m "fix: <brief description>"
git push origin main
git tag -f vX.Y.Z-zh.N && git push origin vX.Y.Z-zh.N --force
bun scripts/release.ts watch
```

The `watch` subcommand re-watches CI for the current commit until all checks pass.
