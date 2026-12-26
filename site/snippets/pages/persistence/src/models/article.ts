import { ApplicationRecord } from "./application-record";

export class Article extends ApplicationRecord {
  static {
    this.validates("title", { length: { maximum: 80 } }); // added after some articles were saved
    this.afterSave((article) => {
      if (article.isPreviouslyNewRecord()) {
        console.log(`New article: ${article.title}`); // not after later saves
      }
    });
  }

  /** Hides the article, whatever its title’s length. */
  async discard(): Promise<boolean> {
    this.discardedAt = new Date();
    return this.save({ validate: false });
  }
}
