import { hasMany } from "@forestfuture/arbor";
import { ApplicationRecord } from "./application-record";
import { Article } from "./article";
import { Tagging } from "./tagging";

export class Tag extends ApplicationRecord {
  taggings = hasMany(Tagging);
  articles = hasMany(Article, { through: "taggings" });
}
