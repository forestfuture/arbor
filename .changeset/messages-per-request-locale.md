---
"@forestfuture/arbor": minor
---

Error messages can be read in each user's language (#211). Declare a language's messages with `this.errorMessages({ blank: "jest wymagane" }, { locale: "pl" })` and its attribute names with `this.humanAttributeNames({ name: "Imię" }, { locale: "pl" })`, then read them inside `withLocale("pl", () => record.errors.fullMessages())`. A message is looked up in the locale current when it's read. One the locale lacks falls back to its language without the region (`pt-BR` to `pt`), then the default locale, then the built-in English. A locale the runtime has no plural rules for throws. The Model static that sets the app's language, `locale` in 0.18.1, is now `defaultLocale`: rename `static override locale = "pl"` to `static override defaultLocale = "pl"`.
