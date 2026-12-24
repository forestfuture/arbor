import { hasMany } from "@forestfuture/arbor";
import { ApplicationRecord } from "./application-record.ts";
import { Comment } from "./comment.ts";

export class Post extends ApplicationRecord {
  comments = hasMany(Comment);
}
