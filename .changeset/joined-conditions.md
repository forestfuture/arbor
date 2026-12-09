---
"@forestfuture/arbor": patch
---

`where`, `whereNot` and the finders by conditions (`findBy`, `exists`, `deleteBy`, …) take conditions on a joined association's attributes under its name. `Article.joins("author").where({ author: { name: "Jane" } })` finds Jane's articles in one query, as `merge(Author.where({ name: "Jane" }))` does, and can sit beside the article's own conditions in one object. A nested association's conditions go under its parent's, and each applies to its own join's table. The association must be joined first, or `where` throws `IncompatibleRelation`.
