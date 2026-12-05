---
"@forestfuture/arbor": minor
---

For adapters, a writer now says how a datetime is sent, as it says how a real is sent in a JSON value. `SqlWriter` has `datetimeText`, `"iso"` by default and `"zonelessUtc"` on `MysqlWriter`. `Adapter` no longer has `datetimeText`, and `MysqlWriter`'s static `datetimeText` is gone, so an adapter built on `MysqlWriter` no longer sets one. Before, one that left it out sent its bulk rows' datetimes as ISO text, which MySQL refused. Apps see no change.
