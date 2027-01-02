import { hasMany } from "@forestfuture/arbor";
import { ApplicationRecord } from "./application-record";
import { Tag } from "./tag";
import { Tagging } from "./tagging";

export class Article extends ApplicationRecord {
  taggings = hasMany(Tagging);
  tags = hasMany(Tag, { through: "taggings" });
}
