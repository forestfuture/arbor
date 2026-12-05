---
"@forestfuture/arbor": patch
---

On MySQL before 9.5, `insertAll`, `upsertAll`, and a list condition such as `where({ ratio: [0.25, ratio] })` keep a `real` attribute's number exact. MySQL's JSON parser rounded many numbers with 16 or 17 digits, or a large exponent, so a bulk write could store `0.9103171217409103` as `0.9103171217409104`, and a list could miss the row holding it. Such a real is now sent as its text, so `onQuery` shows it as text in the bound JSON value. The MySQL page now says how a `json` attribute's numbers round on those servers. For adapters, `SqlWriter` has `realsInJson`, how a bulk write's rows carry a real: `"number"` by default, and `"text"` on `MysqlWriter`, which sends a list's reals the same way.
