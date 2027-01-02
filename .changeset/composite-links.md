---
"@forestfuture/arbor": patch
---

Link records by several columns. `foreignKey` and `primaryKey` each take a list, paired in order with the other side’s key: `order = belongsTo(Order, { foreignKey: ["shopId", "orderId"] })`. Every column counts wherever the association is read, preloaded, joined, written, counted, or touched. Clearing one sets to `NULL` only the columns that allow it and aren’t in the record’s own primary key, so a line item leaves its order and keeps its shop. Writing through a join Model whose two links share a column, as a line item’s order and product share its shop, throws `RecordNotSaved` for a record from another shop.
