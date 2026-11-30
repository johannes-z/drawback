# ADR 0002: M2 view and viewport architecture

- Status: accepted
- Date: 2026-11-29
- Milestone: M2 ([architecture](../architecture.md))

## Context

M2 adds rendering and spatial interaction without weakening the API-first boundary established in M1. Core must remain usable in non-browser runtimes, while custom elements need a common Canvas 2D and optional HTML presentation path.

## Decisions

1. Keep geometry, layer ordering, spatial queries, runtime state and viewport math in the DOM-free `@drawback/core` package. Put DOM creation, Canvas 2D drawing, DPR handling and browser input in `@drawback/canvas`.
2. Make geometry part of an element definition. Shapes are expressed in local coordinates; core owns transforms, bounds, hit testing and spatial indexing.
3. Use an incrementally updated RBush over visual bounds. Layer ranks and element changes are updated before document events are dispatched, so subscribers observe committed query results.
4. Route built-in and custom element rendering through the same `defineRenderer` seam. Keep a fallback renderer for unknown/unregistered types and report renderer errors through editor events.
5. Add an opt-in HTML layer above the scene canvas and below the overlay canvas. HTML views must also provide Canvas drawing; they are culled, cannot interleave with scene elements, and are not an export path.
6. Make the view's lifetime independent of its editor. Disposing/remounting a canvas view removes browser resources while preserving document, viewport and runtime state.
7. Keep gesture handling in a temporary canvas input adapter that calls public viewport APIs. M3 may move the adapter behind its input router without changing the viewport contract.
8. Use a Bun HTML dev server for the playground and Playwright for browser tests and non-gating benchmarks.
9. Keep M2 style resolution tolerant. Strict style validation and the full style model are deferred to M6.

## Consequences

Core can be tested and consumed without DOM libraries. Custom elements use the same geometry/rendering pipeline as built-ins and can add accessible DOM controls where appropriate. HTML stacking and export limitations are explicit rather than hidden behind renderer-specific behavior.

The local benchmark meets the hit-test target but records 18.8–20.5 ms for 1,000 updates on a 50k-element scene, above the 10 ms goal. Copy-on-write staging and changed-record validation are implemented; further batching/profiling of change-set processing and spatial-bound updates remains a performance follow-up. WebKit browser dependencies are installed in CI; the local host used for this implementation could not launch WebKit.
