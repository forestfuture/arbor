---
"@forestfuture/arbor": patch
---

Error messages can give every plural form of the app's language. Set `static override locale = "pl"` on your base class, and a message with a count can have `zero`, `one`, `two`, `few`, `many` and `other` forms, chosen by that language's plural rules: a Polish `tooShort` reads "3 znaki" and "5 znaków". A form a message doesn't give falls back to `other`, a `zero` form is used for 0 in any language, and the built-in English messages keep their English forms. A locale the runtime has no plural rules for is `InvalidModel` when the Model is first used. An app that sets no locale is unchanged.
