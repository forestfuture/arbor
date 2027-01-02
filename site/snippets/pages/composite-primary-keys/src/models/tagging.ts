import { belongsTo } from "@forestfuture/arbor";
import { ApplicationRecord } from "./application-record";
import { Article } from "./article";
import { Tag } from "./tag";

// Its key is articleId and tagId, so an article has each tag once.
export class Tagging extends ApplicationRecord {
  article = belongsTo(Article);
  tag = belongsTo(Tag);
}
