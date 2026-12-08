---
"@forestfuture/arbor": patch
---

The command refuses two kinds of text in `arbor.jsonc` and Wrangler's JSONC config that JSON with comments doesn't allow, where it used to read them as something else. A `/* */` comment between two values now reads as a space, so `[1/**/2]` is refused as `[1 2]` is, where it read as `[12]`. A comma needs an item before it to be a trailing comma, so `[,]` and `{,}` are refused, where they read as empty.
