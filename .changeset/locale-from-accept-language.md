---
"@forestfuture/arbor": patch
---

`ApplicationRecord.localeFor(request)` chooses a request's locale from its `Accept-Language` header (#857), among the locales your app has: its `defaultLocale`, its `locales` files', and those its `errorMessages` and `humanAttributeNames` calls name. It tries the header's languages by weight, each exactly, then by its language (`pl-PL` matches `pl`), then by another region of it (`pt` matches `pt-BR`), and returns the default locale without a match. It takes a Request, the header's text or `null`, never throws, and returns a locale ready for `withLocale`: `withLocale(user.locale ?? ApplicationRecord.localeFor(request), () => record.errors.fullMessages())`.
