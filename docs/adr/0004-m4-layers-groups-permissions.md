# ADR 0004: M4 layers, groups, permissions and modes

- Status: accepted
- Date: 2026-11-29
- Milestone: M4 ([architecture](../architecture.md))

## Context

Layer, group and permission fields existed since M1 as storage only. Fumble needs GM-only layers, owner-only moves and view-only players; the spec requires permission enforcement beyond UI controls, layer/group management and editor modes that never block authoritative updates.

## Decisions

1. **Capabilities** are namespaced strings (`core.move`, `fumble.token.hp`). A registry assigns bit indices so `CapabilitySet` checks are O(1) without a 31-bit limit; public APIs only use strings. Registrations are permanent for the editor's lifetime so indices stay stable.
2. **Deny wins.** Effective permissions = editor defaults − every `deny` along the layer ancestry, group ancestry and element, plus `allow`ed capabilities that are not part of the defaults. A host resolver (`permissions.setResolver`) receives the computed set, the target record and the host actor, and has the final word. Mode restrictions are subtracted last.
3. **Enforcement happens once, at commit,** for `local-user`, `local-api`, `plugin` and `history` origins. A single evaluator maps each change-set operation to required capabilities and checks them against the pre-change state (and the target layer for creates/moves), so a change cannot grant itself access. UI, tools, commands and `transform.eligible` only pre-check with the same rules.
4. **Remote changes are trusted by default.** `sync.applyChanges` skips local permission checks for `remote`, `load` and `migration` origins; `{ trust: 'checked' }` enforces them for untrusted peers. Schema and reference validation always run.
5. **View filtering** (`core.view`) applies to rendering, hit testing, selection, marquee, content bounds, `inRenderOrder` and `intersecting`; `includeRestricted: true` opts out. Raw data APIs and serialization still contain restricted elements — client permissions are not a security boundary.
6. **Modes** are named restriction presets plus composable restriction sets. `view` restricts all mutating capabilities and limits tools to selection and hand. Zen is presentation only.
7. **Groups** are a cross-layer membership relation (D5) with no z-order. Clicking selects the outermost group, double-click enters, Escape exits. Empty groups are removed by a derived update in the same local transaction.
8. **Layers** gain a write API with explicit delete strategies; the last layer cannot be deleted. The active layer is local state used for new elements and falls back to the first eligible layer.
9. Transactions expose `tx.layers` and `tx.groups` so hosts can change layers, groups and elements atomically.
10. The element permission cache is invalidated on changes to permission-relevant fields (`permissions`, `layerId`, `groupId`, `data`, type, `locked`, `hidden`) and fully on any layer/group change. Resolvers that depend on other fields must call `permissions.invalidate()`.

## Consequences

Every local mutation path — pointer, keyboard, commands, API, transactions, undo/redo — is subject to the same checks without per-feature code. Hosts implement roles and ownership in a resolver instead of in documents. Authoritative servers keep working in view mode. Restricted data still reaches clients unless the host filters it server-side.
