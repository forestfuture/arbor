---
"@forestfuture/arbor": patch
---

Error messages and attribute names can come from a JSON file per locale (#856). Import each file and register them on your base class with `static override locales = { en, pl }`. Arbor reads each file's `arbor` key: `messages` and `attributes` (names) for every Model, and under `models` each Model's part by its `modelName` in camelCase, with `attributes` for its names and `messages` for its own messages, as `errorMessages` takes them. Other keys are your app's. A file ranks below the `errorMessages` and `humanAttributeNames` calls of the class it belongs to, so code wins. A Model's files are checked the first time it's used: a locale without plural rules, a message that isn't text or plural forms, a Model your schema doesn't have, or an attribute the Model doesn't have is `InvalidModel`, naming the locale and the key.
