import { afterAll, afterEach, beforeAll, describe, expect, test } from "vite-plus/test";
import type { Adapter } from "../../../packages/arbor/src/adapter.ts";
import { mysqlAdapter } from "../../../packages/arbor/src/adapters/mysql/adapter.ts";
import { UrlConnections } from "../../../packages/arbor/src/adapters/mysql/connections.ts";
import { MysqlDriver } from "../../../packages/arbor/src/adapters/mysql/driver.ts";
import { AnyDatabase } from "../../../packages/arbor/src/database.ts";
import { DatabaseExecutor } from "../../../packages/arbor/src/executor.ts";
import { Model } from "../../../packages/arbor/src/index.ts";
import { MysqlWriter } from "../../../packages/arbor/src/sql/mysql/mysql-writer.ts";
import { openMysqlDatabase, type MysqlDatabase } from "../../support/mysql.ts";

const fixture = new URL("../../fixtures/mysql/fixture.sql", import.meta.url);

class Sample extends Model.define({
  id: { type: "integer", null: false },
  ratio: "real",
  stamp: "datetime",
}) {
  static table = "samples";
}

/**
 * An adapter of its own on MySQL's writer, naming only what an adapter must: nothing about how a
 * datetime or a real travels, which the writer says.
 */
const ownAdapter: Adapter = {
  name: "MySQL, by hand",
  writer: new MysqlWriter(),
  maxBoundValues: mysqlAdapter.maxBoundValues,
  constraintFailure: (error) => mysqlAdapter.constraintFailure(error),
  missingTable: (error) => mysqlAdapter.missingTable(error),
  refusal: (error) => mysqlAdapter.refusal(error),
  databaseFor: (binding, requested) => mysqlAdapter.databaseFor(binding, requested),
};

// An adapter built on MysqlWriter takes each value's form in a JSON value from the writer, so its
// bulk rows and its lists can't travel in different forms (#786). MySQL's strict mode refuses a
// datetime's ISO text in a bulk insert, and its JSON parser rounds some doubles before 9.5 (#775).
describe("an adapter built on MySQL's writer", () => {
  let database: MysqlDatabase;
  let db: AnyDatabase;

  beforeAll(async () => {
    database = await openMysqlDatabase([fixture]);
    db = new AnyDatabase(
      new DatabaseExecutor(ownAdapter, new MysqlDriver(new UrlConnections(database.url))),
    );
  });
  afterAll(() => database.dispose());
  afterEach(async () => {
    await database.pool.query("DELETE FROM samples");
  });

  test("writes a datetime and a real in bulk, and finds them in a list", async () => {
    const samples = db.model(Sample);
    const stamp = new Date("2026-01-02T03:04:05.678Z");
    const ratio = 0.9103171217409103;

    await samples.insertAll([{ id: 1, ratio, stamp }]);

    expect(await samples.where({ stamp: [stamp], ratio: [ratio] }).pluck("id")).toEqual([1]);
  });
});
