import { gte, Model } from "@forestfuture/arbor";
import { schema } from "../db/schema";

// The app's base class, holding the schema `arbor schema` generated from an existing app's
// migrations (site/snippets/db/schema.ts).
abstract class ApplicationRecord extends Model {
  static override schema = schema;
}

// #region overrides
export class Post extends ApplicationRecord {
  static override attributes = {
    metadata: "json", // JSON kept in a plain TEXT column
    legacyNotes: false, // a column this app no longer uses: never read or written
  } as const;
}
// #endregion overrides

// #region timestamps
export class Article extends ApplicationRecord {
  static override attributes = {
    publishedAt: { type: "datetime", storage: "unixSeconds" }, // seconds since 1970
    updatedAt: { type: "datetime", storage: "unixMilliseconds" }, // milliseconds since 1970
  } as const;
}

export function publishedSince(since: Date) {
  return Article.where({ publishedAt: gte(since) });
}
// #endregion timestamps
