import { afterAll, describe, expect, test } from "vite-plus/test";
import { IncompatibleRelation, Model } from "../../../packages/arbor/src/index.ts";
import { connect } from "../../../packages/arbor/src/adapters/sqlite/index.ts";
import { openSqliteFile } from "../../support/sqlite.ts";

class Tagging extends Model.define({ articleId: "integer", tagId: "integer" }) {
  static table = "taggings";
  static primaryKey = ["articleId", "tagId"] as const;
}

// SQLite lets a composite key's columns hold NULL unless they're NOT NULL, twice over if asked (#650).
describe("a composite key whose columns can hold NULL", () => {
  const file = openSqliteFile(
    "CREATE TABLE taggings (article_id INTEGER, tag_id INTEGER, PRIMARY KEY (article_id, tag_id));" +
      "INSERT INTO taggings VALUES (1, NULL), (1, NULL), (1, 1), (2, 1)",
  );
  afterAll(() => file.dispose());

  const taggings = () => connect(file.path).model(Tagging);
  const walked = async (batchSize: number) => {
    const keys: unknown[] = [];
    for await (const { articleId, tagId } of taggings().findEach({ batchSize })) {
      keys.push([articleId, tagId]);
    }
    return keys;
  };

  test("is left out of ids", async () => {
    expect(await taggings().order({ articleId: "asc" }).ids()).toEqual([
      [1, 1],
      [2, 1],
    ]);
  });

  test.each([2, 10])(
    "is refused by batches of %i, which would skip its rows",
    async (batchSize) => {
      await expect(walked(batchSize)).rejects.toThrow(
        new IncompatibleRelation(
          "Tagging's batches follow the primary key, and a row's has a NULL; make its columns (article_id, tag_id) NOT NULL",
        ),
      );
    },
  );

  test("is refused by batches as Relations", async () => {
    const batches = taggings().inBatches({ batchSize: 10 });

    await expect(batches[Symbol.asyncIterator]().next()).rejects.toThrow(IncompatibleRelation);
  });

  test("is refused by signedId, as several rows may share it", async () => {
    const tagging = await taggings().findByOrThrow({ tagId: null });

    await expect(tagging.signedId()).rejects.toThrow(
      new TypeError(
        "signedId signs Tagging's whole primary key (articleId, tagId), and this record's has a NULL",
      ),
    );
  });
});
