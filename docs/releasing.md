# Releasing

The five public packages (`@drawback/core`, `canvas`, `react`, `ui`, `fonts`) are versioned together with [changesets](https://github.com/changesets/changesets) (a `fixed` group in `.changeset/config.json`): a release bumps them all to the same version, and each package's `CHANGELOG.md` lists the changes that touched it. The apps are private and never versioned.

## Day to day

Add a changeset with every user-facing change:

```sh
bun run changeset   # pick packages and bump type, write a short summary
```

It creates `.changeset/<name>.md`. Commit it with the change; its text becomes the changelog entry.

## Cutting a release

On every push to `main`, the [release workflow](../.github/workflows/release.yml) checks for pending changesets:

1. With pending changesets, it opens or updates a **"chore: release"** pull request that runs `bun run version-packages` (`changeset version` + `bun install`): versions bumped, changelogs written, changesets consumed.
2. Merging that pull request runs `bun run release`: build, then [`scripts/publish.ts`](../scripts/publish.ts) packs each package with `bun pm pack` (rewriting `workspace:` ranges), publishes versions not yet on npm with `npm publish --provenance`, tags them (`changeset tag`) and creates GitHub releases.

Locally, `bun run release:dry` builds, packs and runs `npm publish --dry-run` to show what would be published.

### One-time setup

- Create the npm organization `drawback` (or change the scope in every `package.json`).
- Either add an `NPM_TOKEN` repository secret (an npm automation token), or configure [trusted publishing](https://docs.npmjs.com/trusted-publishers) for each package with this repository and `release.yml`; then the token is not needed.
- In the repository settings, allow GitHub Actions to create pull requests (Settings → Actions → General).

## Why changesets, not bumpp and git-cliff

bumpp bumps one version and tags it; git-cliff writes a changelog from conventional commits. Both work for a single package. Changesets is built for monorepos: it bumps each package and its internal dependents, writes per-package changelogs from deliberate release notes instead of commit messages, and batches changes into a reviewable release pull request. The tools overlap (versions, changelogs, tags), so use one or the other, not both.

## The web app

`apps/web` is published to GitHub Pages at <https://johannes-z.github.io/drawback/> by the [pages workflow](../.github/workflows/pages.yml) on every push to `main`. `bun run build:site` builds it into `apps/web/dist` with relative asset URLs; `bun run preview:site` serves the build locally. In the repository settings, set Pages → Source to **GitHub Actions** once.
