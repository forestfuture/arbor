---
"@forestfuture/arbor": patch
---

`save({ validate: false })` saves a record without its validations, for a write that has nothing to do with them, such as a soft delete of an old row that fails a newer rule. The save, create, update, and commit callbacks still run, and `updatedAt` is set. `saveOrThrow` and a batch’s `b.save` take it too. Records saved through an association without `autosave: true` are still validated.
