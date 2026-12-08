---
"@forestfuture/arbor": patch
---

Relations and Models have `whereMissing` and `whereAssociated`, to find records by whether an association links them to a record. `Author.whereMissing("profile")` finds the authors with no profile, through a left join that keeps the rows where the profile's key is NULL. `Author.whereAssociated("articles")` finds the authors with an article, through a join that keeps the rows where the article's key is set, so it finds an author once for each article unless you add `distinct()`. Each takes several association names, and the association's `scope` and the joined Model's default scope decide which records count as linked.
