# History semantics

`editor.history` provides local undo/redo. It never assumes that restoring an older snapshot is valid in a multiplayer session.

## Recording

- Every committed transaction emits `transaction.commit` with its change set, `label`, `history` mode and `mergeKey`.
- The mode defaults by origin: `local-user`, `local-api` and `plugin` → `record`; `remote`, `load`, `migration`, `history` → `skip`. `editor.transact(fn, { history })` overrides it.
- `merge` combines a transaction into the previous entry when both share `mergeKey`, both contain only patch operations, and the previous entry was recorded within the merge window (default 1,000 ms, `history.setMergeWindow`). The merged entry keeps the earliest `prev` and the latest `set` value per field.
- An entry stores the committed change set (including `prev`/`unset`) and the selection before the transaction. Recording a new entry clears the redo stack. The default limit is 100 entries (`history.setLimit`).
- `document.load` clears history unless `load(snapshot, { keepHistory: true })` is used.

## Undo and redo

An inverse change set is built per entry, processing operations in reverse order for undo:

| Operation | Undo                                                                  | Redo                                                     |
| --------- | --------------------------------------------------------------------- | -------------------------------------------------------- |
| `put`     | delete the record if it still equals the created record               | recreate it if the id is free                            |
| `delete`  | recreate `prev` if the id is free                                     | delete it if it still equals `prev`                      |
| `patch`   | per field: revert to `prev` only if the field still has the set value | per field: reapply only if the field still equals `prev` |

Fields or records that no longer match are skipped and reported through `history.conflict { entryId, direction, skipped }`. The entry is still moved to the other stack, so repeated undo continues with older entries. If applying the inverse change set fails validation (for example because a referenced layer is gone), the whole step is reported as a conflict with `error`.

Undo and redo apply through `sync.applyChanges` with origin `{ kind: 'history' }`, so they emit normal `document.change` events and synchronize like any local edit. Undo restores the entry's previous selection; redo selects the surviving elements the entry created or changed. Selection changes never create entries.

## Policies

`history.setPolicy({ record?, invert? })` lets hosts override which commits are recorded and how entries are inverted, for example to implement server-confirmed history. Removing the policy restores the default behavior.

## Not recorded

Viewport, selection, interaction previews, element runtime state and presence never create history entries.
