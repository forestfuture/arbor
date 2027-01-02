---
"@forestfuture/arbor": minor
---

Use tables with composite primary keys. `arbor schema` reads them, where one used to stop the whole schema, and a key is a list of its values wherever one is taken: `Order.find([1, 42])`, `Order.delete([[1, 41], [1, 42]])`, and `Order.findEach({ start: [1, 42] })`. A join table keyed by its two foreign keys works as a Model, through associations included. `arbor g model Tagging article:references tag:references --primary-key article_id,tag_id` writes one.

The type of `Model.primaryKey` is now `string | readonly string[]`, so code that reads it as a string needs to check which it is. A single key whose column and attribute differ in name, such as `user_code`, is now written to the schema under its attribute’s name.
