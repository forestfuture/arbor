import { Article } from "./src/models/article";
import { Author } from "./src/models/author";
import { Bookmark } from "./src/models/bookmark";

export async function joining() {
  // #region joins
  const commented = await Author.joins({ articles: "comments" }).distinct().toArray();
  // #endregion joins
  return commented;
}

export async function joiningThrough() {
  // #region joins-through
  const praised = await Author.joins("comments")
    .where({ comments: { body: "Great read" } })
    .distinct()
    .toArray(); // the authors with a “Great read” comment on one of their articles
  // #endregion joins-through
  return praised;
}

export async function leftJoining() {
  // #region left-joins
  const everyAuthor = await Author.leftJoins("profile").toArray(); // with a profile or not
  // #endregion left-joins
  return everyAuthor;
}

export async function findingByLink() {
  // #region where-missing
  const withoutProfile = await Author.whereMissing("profile").toArray();
  const withArticles = await Author.whereAssociated("articles").distinct().toArray();
  // #endregion where-missing
  return { withoutProfile, withArticles };
}

export async function filteringByJoined() {
  // #region joined-conditions
  const byJane = await Article.joins("author")
    .where({ author: { name: "Jane" } })
    .toArray();
  const janesWithoutBio = await Article.joins({ author: "profile" })
    .where({ title: "Getting started", author: { name: "Jane", profile: { bio: null } } })
    .toArray();
  // #endregion joined-conditions
  return { byJane, janesWithoutBio };
}

export async function readingJoined() {
  // #region joined-values
  const bylines = await Article.joins("author").pluck("title", "author.name");
  // [["Getting started", "Jane"], …]
  const bios = await Author.leftJoins("profile").pluck("name", "profile.bio");
  // an author without a profile reads null: [["Sam", null], …]
  // #endregion joined-values
  return { bylines, bios };
}

export async function merging() {
  // #region merge
  const byAuthorName = await Article.joins("author")
    .merge(Author.order({ name: "asc" }))
    .toArray();
  // #endregion merge
  return byAuthorName;
}

export async function joiningAcrossKeyTypes() {
  // #region across-key-types
  const bookmarks = await Bookmark.joins("article")
    .merge(Article.where({ title: "Getting started" }))
    .toArray();
  // #endregion across-key-types
  return bookmarks;
}
