---
"@forestfuture/arbor": patch
---

`rewhere` and `unscope` take a joined association's attributes under its name. `Article.joins("author").where({ author: { name: "Jane" } }).rewhere({ author: { name: "Sam" } })` finds Sam's articles, and `unscope({ where: { author: "name" } })` drops the condition, whether `where` or a merged Relation put it there. A list of an association's attributes, a nested association's under its parent's, and the Model's own names beside them in a list are taken too. A list or an `sql` fragment in place of a joined association's attributes is now a compile error in `where`, as a record already was.
