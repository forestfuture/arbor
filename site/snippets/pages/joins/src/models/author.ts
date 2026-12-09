import { hasMany, hasOne } from "@forestfuture/arbor";
import { ApplicationRecord } from "./application-record";
import { Article } from "./article";
import { Comment } from "./comment";
import { Profile } from "./profile";

export class Author extends ApplicationRecord {
  articles = hasMany(Article);
  comments = hasMany(Comment, { through: "articles" });
  profile = hasOne(Profile);
}
