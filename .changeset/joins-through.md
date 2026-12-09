---
"@forestfuture/arbor": patch
---

`joins`, `leftJoins`, `whereMissing` and `whereAssociated` take an association through another, which threw `IncompatibleRelation`. `Author.joins("comments")`, where `comments` goes through `articles`, joins `articles` and then `comments`, each with its scope and its Model's default scopes, so it joins the records reading the association finds. Conditions, `merge` and nested joins under its name apply to the table it ends at: `Author.joins("comments").where({ comments: { body: "Great read" } })`. `leftJoins` left-joins every hop.
