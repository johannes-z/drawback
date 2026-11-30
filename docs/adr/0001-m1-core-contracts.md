# ADR 0001: Milestone 1 core contracts

- Status: accepted for the initial implementation
- Date: 2026-11-29
- Milestone: M1 ([architecture](../architecture.md))

## Context

The first implementation slice must validate API-first document, custom element, transaction, serialization, and synchronization contracts before adding a rendering backend or editor UI. The host Fumble application is the eventual pilot, but the library must not depend on it.

## Decisions

1. Implement the standalone project in this `drawback` workspace. Keep the `drawback` name and `@drawback/*` scope provisional. Do not modify the Fumble application until M12.
2. Start with one DOM-free `core` package. Expose package consumers through the package export map and keep rendering, React, and UI packages for later milestones.
3. Store document data as immutable JSON records with stable kind-specific IDs. Use fractional-index keys for record ordering.
4. Define built-in and custom element types through the same registry. Accept synchronous Standard Schema validators; use Valibot for the built-in rectangle.
5. Apply all persistent element mutations through synchronous transactions. Generate field-level change sets, validate external input before committing, and reject failed atomic changes without partial state.
6. Preserve unknown element records verbatim as JSON and permit later registration/migration. Do not discard unsupported custom data.
7. Keep editor state instance-owned. Inject ID generation for deterministic tests and use Web Crypto for default IDs.
8. Use Bun workspaces, strict TypeScript, oxlint, Bun formatting/testing, tsdown, API Extractor, Changesets, and GitHub Actions for the initial developer workflow.

## Consequences

The M1 API is useful headlessly but intentionally does not claim rendering, hit testing, tools, history, permissions, or UI completion. The document identifier is generic and versioned; final package branding remains an open question. The Fumble pilot remains a later integration milestone.
