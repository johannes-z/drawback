# Releasing

The five public packages (`@drawback/core`, `canvas`, `react`, `ui`, `fonts`) are versioned together with [changesets](https://github.com/changesets/changesets) (a `fixed` group in `.changeset/config.json`): a release bumps them all to the same version, and each package's `CHANGELOG.md` lists the changes that touched it. The apps are private and never versioned.

## Versioning: 0.x

The packages are on **0.x** while the API still changes often. On 0.x:

- **Breaking changes are `minor`** (0.2.0 → 0.3.0) and everything else is `patch` (0.2.0 → 0.2.1).
- **`major` changesets are rejected** by `bun run changesets:check` (part of `bun run check`). Changesets turns a major bump of 0.y.z into 1.0.0, so one wrong pick would leave 0.x. Going to 1.0 is a deliberate release (see below).
- 0.0.0-stage, 1.0.0, 1.0.1, 1.0.2 and 2.0.0 were published too early and have been removed from npm. npm never accepts a version number twice, so those numbers can't be used again. A first stable release would be 1.0.3 or 1.1.0, not 1.0.0.

`@drawback/fonts` lists `@drawback/core` as a peer dependency with the range `>=0.1.0`, together with `onlyUpdatePeerDependentsWhenOutOfRange` in `.changeset/config.json`. By default, changesets releases a package that peer-depends on a package getting a minor bump as a **major**. With `workspace:^` the range would be `^0.1.0`, which 0.2.0 leaves, and with `workspace:*` it would be the exact version. Either way, every minor change to core would have released all five packages as a major (that is how 2.0.0 happened).

## Day to day

Add a changeset with every user-facing change:

```sh
bun run changeset   # pick packages and bump type, write a short summary
```

It creates `.changeset/<name>.md`. Commit it with the change; its text becomes the changelog entry. The bump type only proposes the next version; the release decides it.

## Release candidates (automatic)

After [CI](../.github/workflows/ci.yml) passes on a push to `main`, the [release workflow](../.github/workflows/release.yml) publishes the pending changesets as a release candidate. It only does this for the commit CI verified, and only while that commit is still the tip of `main`:

- Versions are the version the changesets would give plus `-rc.<datetime>`, for example `0.3.0-rc.20261201093000`.
- They go to the npm dist-tag **`rc`**, never `latest`. Try them with `npm i @drawback/ui@rc`. Normal ranges like `^0.2.0` never resolve to a prerelease.
- Each one gets a GitHub **prerelease** and tag `vX.Y.Z-rc.<datetime>` on the verified commit, with the notes from the changesets.
- Nothing is committed: the version only exists in the workflow's checkout.

`bun run release:rc` does the same locally. It rewrites versions and changelogs in the working tree, so discard those changes afterwards.

## Stable releases (manual)

1. Run the **Release** workflow from the Actions tab (`gh workflow run release.yml -f version=0.3.0`). Leave `version` empty to use the version the changesets give, or set it to choose the version yourself (`scripts/set-release-version.ts`).
2. It opens a **"chore: release vX.Y.Z"** pull request: changesets applied, versions set, changelogs written. Review it and edit it if needed.
3. GitHub starts no workflows for pull requests opened by a workflow, so CI doesn't run on it by itself. Close and reopen the pull request to run CI, or merge it with your ruleset bypass (it only changes versions and changelogs).
4. Merging it lets the next CI run on `main` publish the new versions to `latest` ([`scripts/publish.ts`](../scripts/publish.ts): `bun pm pack` rewrites `workspace:` ranges, `npm publish --provenance`) and create the GitHub release and tag `vX.Y.Z`.

Releases and tags are per version, not per package (`v0.2.0`, not `@drawback/core@0.2.0`): the packages always share one version. The release notes combine the packages' changelog sections for that version.

Locally, `bun run release:dry` builds, packs, runs `npm publish --dry-run` and prints the release notes. `bun run release` publishes from your machine and creates the GitHub release with the `gh` CLI.

### One-time setup

- Create the npm organization `drawback` (or change the scope in every `package.json`).
- Publish each package once from your machine (`bun run release`). npm only lets you configure trusted publishing on a package that exists, so CI can't make the first publish.
- Configure [trusted publishing](https://docs.npmjs.com/trusted-publishers) for each package with this repository and `release.yml` (`npm trust github @drawback/<name> --repo johannes-z/drawback --file release.yml --allow-publish`). No npm token is stored in the repository. Release candidates and stable releases both publish from `release.yml` for this reason.
- In the repository settings, allow GitHub Actions to create pull requests (Settings → Actions → General).

## CI

- [CI](../.github/workflows/ci.yml) runs on pull requests and pushes to `main`: `bun run check` and the Chromium browser tests, in parallel (a few minutes). Its `ci` job is the check the `main` ruleset requires.
- [Nightly](../.github/workflows/nightly.yml) runs the other browser projects (Chromium at 2× pixel density, Firefox, WebKit), the Windows check and the benchmarks every night and on demand. It does not block merges or releases.
- Screenshot baselines come from the CI runner image, since font rendering differs between systems. Local runs skip the pixel comparisons (`PW_SNAPSHOTS=1` compares anyway). After an intended visual change, run the [Update screenshots](../.github/workflows/update-snapshots.yml) workflow on that branch: it regenerates the baselines of the tests tagged `@visual` (tag new screenshot tests too) and commits them to the branch only if every one of those tests passes.

## Why changesets, not bumpp and git-cliff

bumpp bumps one version and tags it; git-cliff writes a changelog from conventional commits. Both work for a single package. Changesets is built for monorepos: it bumps each package and its internal dependents, writes per-package changelogs from deliberate release notes instead of commit messages, and batches changes into a reviewable release pull request (opened on demand here, see above). Only its versioning and changelogs are used; publishing, tags and GitHub releases come from `scripts/publish.ts`.

## The web app

`apps/web` is published to GitHub Pages at <https://johannes-z.github.io/drawback/> by the [pages workflow](../.github/workflows/pages.yml) on every push to `main`. `bun run build:site` builds it into `apps/web/dist` with relative asset URLs; `bun run preview:site` serves the build locally. In the repository settings, set Pages → Source to **GitHub Actions** once. The same workflow adds the bundle size history from the `bench-data` branch under `/bench/`; the branch is only storage and must not be set as a Pages source.
