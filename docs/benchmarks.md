# M2 benchmark baseline

The Playwright driver in `apps/bench` starts the Bun playground if needed, uses headless Chromium at 1440x900/DPR 1, and writes a timestamped JSON result under `bench-results/`. CI uploads this directory as a non-gating artifact. Results are a development-machine baseline, not a cross-machine performance guarantee.

## Regression checks

Three layers, from cheapest and strictest to slowest and loosest:

- **Work counts** (`packages/core/test/work-scaling.test.ts`, part of `bun run test`): editing, undo/redo and remote changes must compute geometry and validate props for the same number of elements in a 500- and a 5,000-element document. Counts are deterministic, so this fails pull requests without timing noise.
- **Bundle budgets** (`bun run size`, part of `bun run check`): brotli size of each package's `dist/*.mjs`. Raise a budget in the change that explains the growth. Every push to `main` also records the sizes on the `bench-data` branch, and the [pages workflow](../.github/workflows/pages.yml) publishes the history chart at <https://johannes-z.github.io/drawback/bench/>.
- **Timing comparison** (`bun run bench:interaction -- old .`, `bun run bench:workload -- old .`, for example against a `git worktree` of the latest release): the checkouts run alternately on the same machine, so its speed cancels out, and the script reports medians with their median absolute deviation. A metric regresses when the last checkout's median is more than `--threshold` percent (default 10) worse and an exact one-sided Mann-Whitney test gives p < 0.05; the script then exits with 1. Use at least 4 runs per checkout: with 3 the test can never reach significance.

The tables below are dated records and were taken with the earlier "fastest run" method.

The scenes are deterministic and seeded. `applyChanges1kAt50k` loads a 50k-element scene before starting its timer, then includes JSON parsing and application of 1,000 geometry patches. Pan timings include one animation-frame wait per step. `mountDispose100` cycles one view through 100 mount/dispose pairs and verifies exactly one canvas root remains afterward; it is a DOM lifecycle check, not a JavaScript heap measurement.

## Recorded baseline

Recorded 2026-11-29 after copy-on-write record staging; the update scenario was a single sample per run and measured 18.8 ms and 20.5 ms in two runs:

- Platform: Linux x64; Chromium reports 16 logical CPUs; browser `159.0.8154.6`.
- Viewport: 1440x900 CSS pixels, device pixel ratio 1.
- CPU model and browser-host memory were not captured.

| Scenario                         |                                  Result |
| -------------------------------- | --------------------------------------: |
| Pan, 300 frames                  |             median 16.7 ms; p95 18.0 ms |
| Zoom sweep, 0.1-30               |             median 16.6 ms; p95 16.8 ms |
| Serialize 10k elements           |               7.6 ms for 10,003 records |
| Apply 1k changes to 50k elements | 20.5 ms latest sample; status `applied` |
| 10k hit tests                    |                 median 0 ms; p95 0.1 ms |
| 1k intersection queries          |               median 0.5 ms; p95 0.6 ms |
| 100 mount/dispose cycles         | 839 ms; exactly one canvas root remains |

The hit-test p95 is below the 1 ms target. The update path is above the 10 ms goal. M2 addressed the full-map bottleneck with a copy-on-write record overlay, changed-key diffing, and targeted reference validation; layer/group changes still trigger full collection validation to preserve referential and acyclic-hierarchy guarantees. The current update workload also normalizes the incoming change set and updates visual bounds and the spatial index for every changed element.

**Follow-up:** profile and batch spatial-bound/index updates and reduce per-operation normalization/canonical-diff overhead before using this baseline to judge production-scale collaboration. Re-run the same deterministic workload on the M12 reference hardware before revising the target.

Local Chromium and Firefox browser tests are part of the validation workflow. The implementation host lacked WebKit's required system libraries; CI installs Chromium, Firefox and WebKit dependencies and runs the full browser suite.

## Review follow-up (2026-11-29)

A code review of M0–M2 found that local transactions copied the full record map several times per commit and that `createMany` was quadratic (it scanned all records for every new element's order key). Local drafts are now copy-on-write with per-layer order caches and targeted reference validation. Measured in Bun on the development machine with a 50k-element document:

| Scenario                           |     Before review | After review |
| ---------------------------------- | ----------------: | -----------: |
| `elements.update` (single element) |           ~30 ms¹ |       0.2 ms |
| `createMany` 8,000 elements        |             3.2 s |       217 ms |
| `createMany` 50,000 elements       | > 120 s (aborted) |        1.5 s |
| `applyChanges` 1k patches (steady) |            ~20 ms |     16–22 ms |

¹ Extrapolated from 1.5 ms at 2k and 5.0 ms at 8k elements.

Remote application remains above the 10 ms goal; the profile is dominated by JSON cloning/freezing during change-set normalization. This stays a documented follow-up.

## M3 baseline (2026-11-29)

Same machine and methodology (headless Chromium, 1440x900, DPR 1). New scenarios:

| Scenario                                           | Result                                          |
| -------------------------------------------------- | ----------------------------------------------- |
| Drag preview of 500 elements, 1k scene, 120 frames | median 16.7 ms; p95 17.3 ms (frame-locked)      |
| Undo / redo of a 1k-element move on a 10k scene    | 25.6 ms / 29.6 ms                               |
| 50 keyboard nudges of 100 selected elements        | median 4.8 ms each; merged into 1 history entry |
| Full-scene frame with ~9,500 visible elements      | median ~102 ms                                  |
| 100 mount/dispose cycles (50k scene loaded)        | 873 ms; exactly one canvas root remains         |

The drag preview meets the frame target. Drawing every element of a 10k scene at once is far over budget; it is a Canvas 2D rendering cost carried over from M2 (per-element transform, path and stroke) rather than an M3 regression, and is tracked as a rendering follow-up (batching by style, cached bitmaps for static layers, level-of-detail when zoomed out). Undo/redo of very large transactions is dominated by change-set normalization, like `applyChanges` above.

## M4 baseline (2026-11-29)

Same machine and methodology. The playground now installs a host permission resolver (GM/player demo) and a layer panel that re-renders on editor events, so browser numbers include that host work.

| Scenario                                                      | Result                      |
| ------------------------------------------------------------- | --------------------------- |
| `permissions.can` for all 10k elements, cold cache (resolver) | 24.3 ms total               |
| `permissions.can`, warm cache                                 | p95 < 0.1 ms per call       |
| 1k hit tests with resolver installed                          | 22.3 ms total               |
| Enforced 1k-element move (browser, one sample, cold cache)    | 50 ms                       |
| Enforced 1k-element move (Bun, warm, 40-run average)          | 27.4 ms (M3: ~26 ms)        |
| Undo / redo of a 1k-element move (browser)                    | 25.7 ms / 49.3 ms           |
| Drag preview of 500 elements                                  | median 16.7 ms; p95 17.2 ms |

Permission checks are O(1) after caching; enforcement adds about 5% to a large local commit in isolation. The higher browser numbers for the one-shot move and redo include a cold permission cache after a role switch and the playground's own listeners (panel and toolbar re-rendering). The element permission cache only evicts entries when permission-relevant fields change, so repeated geometry edits keep cached results.

## M5 baseline (2026-11-29)

Same machine and methodology.

| Scenario                                                                                       | Result                      |
| ---------------------------------------------------------------------------------------------- | --------------------------- |
| 20 remote cursors + 5 laser trails updated every frame (overlay canvas only)                   | median 16.6 ms; p95 19 ms   |
| 10 peers × 50-element remote previews updated every frame (60 Hz), 10k scene, partial viewport | median 22.9 ms; p95 27.3 ms |
| Apply 1k leaf-path patches (`style.strokeWidth`) on a 50k scene                                | 34.2 ms                     |
| Apply 1k geometry patches (`x`) on a 50k scene                                                 | 19.9 ms                     |

Presence and lasers stay on the overlay canvas and hold the frame budget. The remote preview scenario sends 600 preview messages per second (twice the planned 10 × 30/s) and includes the scene redraw; at 30 Hz per peer the per-frame cost roughly halves. Leaf-path patches on style fields go through full record normalization and change visual bounds, so they cost more than the geometry fast path; this is a follow-up for change-set application performance.

## M6 baseline (2026-11-29)

Same machine and methodology. Scenarios load an empty document first; targets are the M6 milestone targets.

| Scenario                                                      | Result                                                    | Target          |
| ------------------------------------------------------------- | --------------------------------------------------------- | --------------- |
| Commit a 1,000-point freedraw stroke (`elements.create`)      | median 4.1 ms; p95 6.9 ms; commit-to-paint median 16.9 ms | ≤ 2 ms; 1 frame |
| Drag 500 targets with 500 bound arrows (preview, 120 frames)  | median 16.7 ms; p95 17.9 ms; preview compute p95 3.8 ms   | p95 ≤ 16.7 ms   |
| Commit of that drag (500 targets + 500 derived connector ops) | 64.9 ms, one change set                                   | —               |
| 10k hit tests on 50k mixed elements incl. lines/freedraw      | median 0 ms; p95 0.1 ms                                   | p95 ≤ 1 ms      |
| Pan 2,000 hachure/cross-hatch-filled rectangles (120 frames)  | median 21.8 ms; p95 26.9 ms                               | p95 ≤ 16.7 ms   |
| `styles.apply` (2 keys) to 10k mixed elements on a 50k scene  | 910 ms                                                    | ≤ 50 ms         |

The hit-test target is met and the bound-arrow drag is frame-locked (its 17.9 ms p95 equals the plain M3 drag and includes rAF jitter; the derived preview compute is 3.8 ms). Deviations:

- **`styles.apply` at 10k** is dominated by the general transaction pipeline, not by style logic: a raw `transact` with 10k `style` updates costs the same (~750 ms in Bun). A profile attributes the time to per-record cloning/freezing, normalization (`normalizeElement`, style validation), `makeRecordDiff` and spatial index updates — about 75 µs per updated element, the same per-element cost as M4's enforced 1k move. This is the change-set normalization follow-up recorded since M2; a batched update fast path is required before the 50 ms target is reachable.
- **Freedraw commit** pays the same per-record normalization on a 3,000-number `props.points` array (validation, clone, freeze, leaf diff). The stroke paints on the next frame. Rendering caches the perfect-freehand outline per record revision; the live outline is recomputed per preview frame rather than extended incrementally.
- **Hachure pan** caches the hatch path per shape; the remaining cost is Canvas 2D clipping and stroking 2,000 clipped line sets each frame. This belongs to the static-layer bitmap caching follow-up recorded in M3.

## M7 baseline (2026-11-29)

Same machine and methodology (`bun run bench`, Chromium, Canvas 2D measurer with the bundled fonts). Targets are the M7 milestone targets.

| Scenario                                                                 | Result                      |
| ------------------------------------------------------------------------ | --------------------------- |
| `createMany` of 10k labelled rectangles (layout + label growth)          | 1,599 ms                    |
| Layout of those 10k labels from fresh record objects (width cache warm)  | 214 ms (21 µs per label)    |
| Same layouts again (per-record layout cache)                             | 0.7 ms                      |
| Width cache hit rate over the run                                        | 92 %                        |
| Pan over 5k text elements at zoom 0.5 (120 frames)                       | median 16.6 ms; p95 17.8 ms |
| Typing at ~1k characters in a fixed box (`update` to next frame)         | median 16.7 ms; p95 16.8 ms |
| `styles.apply({ fontSize })` on 1k auto-size texts (refit in one commit) | 126 ms                      |

Text panning and typing hold the frame budget. Creating 10k labelled shapes costs about three times the unlabelled `createMany`: most of it is the per-record transaction pipeline (label growth rewrites `h` for most of these records) plus one layout per label. The first M7 run measured 4.1 s and 91 ms per keystroke; profiling showed the LRU width cache evicting through `Map#keys()` after many deletes, which degraded to linear scans in both Bun and Chromium. It was replaced with a two-generation cache. `styles.apply` on auto-size text pays the same per-record cost as other style applications (see M6).

## M8 baseline (2026-11-29)

Same machine and methodology. Images come from the playground dev server's generated sample PNGs; every asset uses a distinct URL.

| Scenario                                                                      | Result                                      |
| ----------------------------------------------------------------------------- | ------------------------------------------- |
| First paint of 50 visible 400×200 images (insert to all `ready`)              | 71 ms                                       |
| Pan over 500 images (50 assets) at zoom 0.25, 120 frames                      | median 16.7 ms; p95 17.3 ms                 |
| Same at zoom 1                                                                | median 16.7 ms; p95 17.3 ms                 |
| Decoded memory, 10 images of 2048×2048, at zoom 0.5 and after zooming to 0.05 | 170 MB in both cases (10 downscaled copies) |
| `assets.referencedBy({ visibleTo })` on a 10k-element scene (5k images)       | 13.7 ms                                     |

Image panning holds the frame budget. Zoomed-out images draw downscaled copies, but the full-resolution bitmaps stay decoded until the memory budget (256 MB by default) forces eviction, so zooming out alone does not lower memory. Releasing full-resolution bitmaps while keeping downscaled copies is a follow-up.

## M9 baseline (2026-11-29)

Same machine and methodology. Grid size 20 (square with `majorEvery: 5`).

| Scenario                                                            | Result                             |
| ------------------------------------------------------------------- | ---------------------------------- |
| Pan with a square grid at zoom 0.25 / 1 / 4 (60 frames each)        | median 16.6–16.7 ms; p95 17 ms     |
| Pan with a pointy hex grid at zoom 0.25 / 1 / 4                     | median 16.6–16.7 ms; p95 ≤ 19.7 ms |
| `snapBox` for 50 moving elements among 10k (alignment, 120 queries) | median 0.3 ms; p95 0.5 ms          |
| 1,000,000 `grid.cellAt` calls on a rotated flat hex grid            | 161 ms                             |

Grid drawing and snapping stay well inside the frame budget. At zoom 0.25 the size-20 square grid draws only major lines (5 px per cell), and the hex grid is skipped below 8 px per cell.

## M10 baseline (2026-11-29)

Same machine and methodology. Shapes are rectangles and ellipses (every fifth hachure-filled) on a 60-unit grid.

| Scenario                                                             | Result |
| -------------------------------------------------------------------- | ------ |
| Copy 1k elements (`clipboard.serialize`)                             | 8.7 ms |
| Paste 1k elements (validation, remapping, one transaction)           | 134 ms |
| Replace-import a 50k-record JSON file (33 MB: parse, validate, load) | 3.5 s  |
| PNG export of 10k elements at scale 0.5                              | 308 ms |
| SVG export of 1k elements                                            | 38 ms  |
| Bundle export of 20 images (bytes supplied by `fetchAsset`)          | 4.4 ms |

Import cost is dominated by `document.load` validation of 50k records; the first measurement (5.0 s) validated the snapshot twice, which is now avoided. Paste is dominated by record normalization of untrusted payload data.

## M11 baseline (2026-11-29)

Same machine. UI scenarios run in `apps/editor` (React development build) with 1,000 shapes, the layers panel open and the minimap visible.

| Scenario                                              | Result                                    |
| ----------------------------------------------------- | ----------------------------------------- |
| Pan 300 frames, bare playground canvas (reference)    | median 16.6 ms; p95 17.7 ms               |
| Pan 300 frames with `<DefaultEditor>` mounted         | median 16.7 ms; p95 17.8 ms               |
| DOM mutations in the UI overlay during a 60-frame pan | 0                                         |
| Selection change to next frame                        | median 16.6 ms (one frame)                |
| Layers panel scroll through 50,000 rows (30 steps)    | median 16.7 ms per step; 26 rows rendered |

The first measurement showed 36 ms pans and 90 ms selection changes: the scroll-to-content check recomputed visual content bounds on every event, and the minimap redrew every element and reassigned its canvas size each frame. Content bounds are now cached per document revision, and the minimap caches its element layer while only the viewport moves.

## M12 baseline and v1.0 pass (2026-11-29)

Same machine, full suite (`bench-results/m12-*.json`). Every earlier scenario stays within run-to-run noise of its M11 value; for example 10k-element full render is 136.6 ms (M11: 134.1 ms; M11 code re-measured the same day: 140.4 ms), pans stay at one frame, and `applyChanges1kAt50k` is 23.5 ms.

New server-authority scenario (headless `core`, run in Bun): a 10,000-element scene with a GM-only layer holding 10% of the elements, one player sending 1,000 single-element moves with `trust: 'checked', actor`, each committed change projected with `sync.project` for 10 viewers (1 GM, 9 players).

| Scenario                                                   | Result                      |
| ---------------------------------------------------------- | --------------------------- |
| 1,000 checked applies, each projected for 10 viewers       | 208 ms total                |
| Per change (apply + 10 projections)                        | median 0.18 ms; p95 0.29 ms |
| `document.snapshotFor(player)` on the 10,000-element scene | 61 ms                       |

The first M12 run showed a 30% slower full render: the canvas link-badge pass queried every visible element on each overlay frame. The view now caches the linked elements per document revision, which removed the regression. The benchmark loads the built packages, so measure after `bun run build`.

Documented deviations from the §11.2 targets carry into 1.0 unchanged: applying a remote change set that touches 1,000 elements at 50k elements (23.5 ms against 10 ms), drawing all 10k elements in one frame (136.6 ms), `styles.apply` on 10k elements and creating 10k text labels. Each is a known cost of the general transaction or Canvas 2D pipeline, recorded with its follow-up in the sections above.

## M13 baseline (2026-11-30)

Same machine, full suite (`bench-results/m13-*.json`). Every bench scene now renders with artist roughness (the default), so the render rows measure hand-drawn strokes and fills.

| Scenario                                | M12      | M13      |
| --------------------------------------- | -------- | -------- |
| 10k-element full render                 | 136.6 ms | 148.2 ms |
| Default editor pan, 300 frames (median) | 16.7 ms  | 20.5 ms  |
| Pan over 2,000 hachure-filled shapes    | 21.9 ms  | 30.5 ms  |
| PNG export of 10,000 elements           | 285 ms   | 593 ms   |
| SVG export of 1,000 elements            | 31.7 ms  | 55.8 ms  |

Rough paths are generated once per element revision. The view keys the cache by its per-record shape, and PNG export by the record. Generating rough paths on every frame made the first measurement 1.6× slower for full renders and 2.5× slower for hachure pans. The remaining cost comes from rasterizing the Bézier strokes and hachure lines that roughjs produces. Drawing each hachure line only once made no measurable difference, so fills keep Excalidraw's look. Exports generate rough paths for every element once, which explains the export rows. Architect (`roughness: 0`) draws the clean M12 geometry at M12 cost.

`exportBundle20Images` varied between 5 and 17 ms across runs without code in its path changing. It runs after the 10k PNG export, so the variation is attributed to garbage collection.

## Interaction benchmark (2026-12-03)

`bun run bench:interaction [old-checkout] .` drives the default editor with DOM events at an uncapped frame rate on the real GPU (1920x1080, DPR 1, 10,000-element document) and compares checkouts in interleaved runs. Times are the mean per frame of the fastest of 4–5 runs; "drop" is the main-thread work after releasing the pointer.

| Scenario            |  Before |   After | Factor |
| ------------------- | ------: | ------: | -----: |
| Pan, 10k on screen  | 62.1 ms |  2.4 ms |  25.8x |
| Pan, 1k on screen   |  9.2 ms |  1.2 ms |   7.7x |
| Zoom, 10k on screen | 37.8 ms |  6.0 ms |   6.3x |
| Zoom, 1k on screen  |  4.7 ms |  2.6 ms |   1.8x |
| Marquee select      |  8.3 ms |  0.3 ms |  24.2x |
| Move 1 element      |  8.5 ms |  0.5 ms |  18.7x |
| Draw freehand       |  8.3 ms |  0.6 ms |  14.3x |
| Move 500 elements   | 26.4 ms | 10.8 ms |   2.5x |
| Resize 500 elements | 28.6 ms | 22.9 ms |   1.3x |
| Drop 500 elements   |  133 ms |   87 ms |   1.5x |
| Drop 1 element      | 29.6 ms | 21.8 ms |   1.4x |

Crowded scenes keep the last frame and repaint only what changed (`view/retained.ts`). 250 ms after the last change one exact full repaint runs, which costs as much as a frame did before.

## Image loading (2026-12-03)

Same machine, default editor at 1920x1080, best of 2–3 runs. The value is the longest frame while the images load; 17 ms is a normal frame at 60 Hz.

| Scenario                      | Chromium before | After | Factor | Firefox before | After | Factor |
| ----------------------------- | --------------: | ----: | -----: | -------------: | ----: | -----: |
| Drop a 24 MP photo            |           64 ms | 19 ms |   3.4x |         191 ms | 42 ms |   4.5x |
| Drop a 48 MP map              |          116 ms | 30 ms |   3.9x |         360 ms | 24 ms |    15x |
| Drop 12 photos                |           41 ms | 40 ms |   1.0x |          88 ms | 71 ms |   1.2x |
| Open a board with 24 images   |           52 ms | 22 ms |   2.4x |          84 ms | 31 ms |   2.7x |
| Zoom into the map (full size) |          199 ms | 20 ms |    10x |          65 ms | 38 ms |   1.7x |

Browsers decode images in the background; `assets/decoder.ts` then shrinks them tile by tile, only as large as they appear on screen. No web worker is involved.

WebKit (Playwright's Linux build), longest frame and the total time frames were late:

| Scenario                      | Longest before |  After | Factor | Late before |    After | Factor |
| ----------------------------- | -------------: | -----: | -----: | ----------: | -------: | -----: |
| Drop a 24 MP photo            |         409 ms | 162 ms |   2.5x |    1,345 ms |   153 ms |   8.8x |
| Drop a 48 MP map              |         725 ms | 285 ms |   2.5x |    2,575 ms |   286 ms |   9.0x |
| Drop 12 photos                |         127 ms |  55 ms |   2.3x |    2,707 ms |   360 ms |   7.5x |
| Open a board with 24 images   |         117 ms | 113 ms |   1.0x |    2,076 ms |   444 ms |   4.7x |
| Zoom into the map (full size) |         240 ms | 294 ms |   0.8x |    2,677 ms | 2,966 ms |   0.9x |

This build decodes on the main thread, which is most of what remains.

## Workload benchmark (2026-12-03)

`bun run bench:workload [old-checkout] .` covers bulk edits, large documents, export, multiplayer, memory, slow devices and startup in the default editor (`--browser=firefox` or `--browser=webkit` for the others). Best of 2–3 runs, interleaved. "Block" is the longest time the page could not respond.

| Scenario                                 | Chromium before |  After | Factor | Firefox before |    After | Factor |
| ---------------------------------------- | --------------: | -----: | -----: | -------------: | -------: | -----: |
| Restyle 10k elements                     |          850 ms | 387 ms |   2.2x |       1,059 ms |   613 ms |   1.7x |
| Create 10k labelled shapes               |        1,541 ms | 854 ms |   1.8x |       1,762 ms | 1,133 ms |   1.6x |
| Paste 1k elements                        |          203 ms | 157 ms |   1.3x |         303 ms |   282 ms |   1.1x |
| Undo a move of 1k elements               |           48 ms |  38 ms |   1.3x |         109 ms |    76 ms |   1.4x |
| Remote move of 1k of 50k elements        |          132 ms |  79 ms |   1.7x |         336 ms |   218 ms |   1.5x |
| Remote restyle of 1k of 50k elements     |          160 ms |  65 ms |   2.5x |         282 ms |   110 ms |   2.6x |
| Open a 50k document                      |           3.9 s |  1.6 s |   2.5x |          6.0 s |    2.7 s |   2.2x |
| Exact repaint after a pan, 10k (block)   |           70 ms |  24 ms |   3.0x |         160 ms |    33 ms |   4.8x |
| PNG export of 10k (block)                |          686 ms | 142 ms |   4.8x |       1,241 ms |   233 ms |   5.3x |
| PNG export of 10k (total)                |           1.1 s |  1.3 s |   0.8x |          1.9 s |    2.5 s |   0.8x |
| 10 people move 50 elements each (frame)  |         14.2 ms | 6.6 ms |   2.2x |        26.1 ms |  14.3 ms |   1.8x |
| 10 people commit 5 elements each (frame) |          8.8 ms | 3.6 ms |   2.4x |        26.5 ms |   9.2 ms |   2.9x |

Resizing 500 elements (`bench:interaction`) went from 23.5 to 16.2 ms per frame (1.4x).

Baselines without a change worth making:

| Scenario (Chromium)                                     |          Result |
| ------------------------------------------------------- | --------------: |
| Memory growth over a long session (four times the work) | 2.3 MB (2.7 MB) |
| DOM nodes and listeners gained in a long session        |               0 |
| Canvas memory on a 4K screen                            |           66 MB |
| Phone, 4x slower processor: pan, pinch, draw (frame)    |      3.7–4.9 ms |
| Tablet, 4x slower processor: pan, pinch, draw (frame)   |      1.9–8.8 ms |
| Startup, 4x slower processor                            |          463 ms |
| JavaScript of the default editor (Brotli, with React)   |          227 kB |

WebKit (Playwright's Linux build):

| Scenario                                 |   Before |    After | Factor |
| ---------------------------------------- | -------: | -------: | -----: |
| Restyle 10k elements                     |   976 ms |   604 ms |   1.6x |
| Create 10k labelled shapes               | 1,696 ms | 1,249 ms |   1.4x |
| Paste 1k elements                        |   498 ms |   325 ms |   1.5x |
| Undo a move of 1k elements               |   239 ms |   102 ms |   2.3x |
| Remote move of 1k of 50k elements        |   499 ms |   342 ms |   1.5x |
| Remote restyle of 1k of 50k elements     |   423 ms |   174 ms |   2.4x |
| Open a 50k document                      |    4.5 s |    2.0 s |   2.3x |
| Exact repaint after a pan, 10k (block)   |   422 ms |   143 ms |   3.0x |
| PNG export of 10k (block)                | 4,175 ms | 2,393 ms |   1.7x |
| PNG export of 10k (total)                |    4.2 s |    3.8 s |   1.1x |
| 10 people move 50 elements each (frame)  |   138 ms |    60 ms |   2.3x |
| 10 people commit 5 elements each (frame) |   178 ms |    56 ms |   3.2x |

Slow devices are emulated on a desktop GPU, and Safari on Apple hardware is not measured.
