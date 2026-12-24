import { hasMany } from "@forestfuture/arbor";
import { ApplicationRecord } from "./application-record.ts";
import { Post } from "./post.ts";

export class Author extends ApplicationRecord {
  posts = hasMany(Post);
}
