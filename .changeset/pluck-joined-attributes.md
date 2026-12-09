---
"@forestfuture/arbor": patch
---

`pluck` and `pick` read a joined Model's attributes by the association's path (#441): `Article.joins("author").pluck("title", "author.name")` resolves to `[title, name]` tuples in one query, nested as `"author.profile.bio"`. Each joined value is read as its Model's attribute, or `null` where a left join links nothing.
