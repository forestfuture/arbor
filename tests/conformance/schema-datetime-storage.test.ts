import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { column, Model, sql, type TableAttributes } from "../../packages/arbor/src/index.ts";
import { d1 } from "../../packages/arbor/src/adapters/d1/index.ts";
import { openHarness, type Harness } from "../support/harness.ts";

// A generated schema for a database whose datetimes are Unix times in milliseconds (#915): one
// column kept in seconds by its declared type, and one in ISO text.
const schema = {
  adapter: d1({ binding: "DB" }),
  datetimeStorage: "unixMilliseconds",
  tables: {
    guarded_stamps: {
      attributes: {
        id: { type: "integer", null: false },
        seconds: { type: "datetime", storage: "unixSeconds" },
        milliseconds: { type: "datetime", storage: "unixMilliseconds" },
        mappedAt: { type: "datetime", storage: "unixMilliseconds" },
        iso: "datetime",
      },
      primaryKey: "id",
    },
  },
} as const;

abstract class StampRecord extends Model {
  static override schema = schema;
}

// The interface stands in for the declarations arbor schema generates in another file.
/* oxlint-disable typescript/no-unsafe-declaration-merging */
class Stamp extends StampRecord {
  static override table = "guarded_stamps";
}
interface Stamp extends TableAttributes<typeof schema.tables.guarded_stamps.attributes> {}
// The same table read as attributes that aren't datetimes, in a database that binds a Date as
// milliseconds: a Date beside any of them never compares with what it holds.
const otherTypes = {
  ...schema,
  tables: {
    guarded_stamps: {
      attributes: {
        id: { type: "integer", null: false },
        iso: "date",
        milliseconds: "time",
        mappedAt: "string",
        seconds: "integer",
      },
      primaryKey: "id",
    },
  },
} as const;

abstract class OtherTypesRecord extends Model {
  static override schema = otherTypes;
}

class Reading extends OtherTypesRecord {
  static override table = "guarded_stamps";
}
interface Reading extends TableAttributes<typeof otherTypes.tables.guarded_stamps.attributes> {}
/* oxlint-enable typescript/no-unsafe-declaration-merging */

describe("a bare Date in a fragment, in a schema whose datetimeStorage is a Unix time (#915)", () => {
  let harness: Harness;

  beforeAll(async () => {
    harness = await openHarness();
    return () => harness.dispose();
  });
  beforeEach(async () => {
    await harness.exec("DELETE FROM guarded_stamps");
    await harness.exec("INSERT INTO guarded_stamps (id, milliseconds) VALUES (1, ?), (2, ?)", [
      day.getTime(),
      later.getTime(),
    ]);
  });

  const stamps = () => harness.connect().model(Stamp);
  const day = new Date("2026-09-11T08:27:49.113Z");
  const later = new Date("2026-09-12T08:27:49.113Z");
  const idsWhere = async (fragment: ReturnType<typeof sql>) =>
    (await stamps().where(fragment).order({ id: "asc" }).pluck("id")) as number[];

  test("binds as that Unix time beside a column kept so", async () => {
    expect(await idsWhere(sql`${column("milliseconds")} = ${day}`)).toEqual([1]);
    expect(await idsWhere(sql`${later} > ${column("milliseconds")}`)).toEqual([1]);
  });

  test("binds as that Unix time inside an expression, where no column is beside it", async () => {
    expect(await idsWhere(sql`abs(${column("milliseconds")} - ${later}) < 1000`)).toEqual([2]);
  });

  test("binds as that Unix time in an update's fragment", async () => {
    await stamps()
      .where({ id: 1 })
      .updateAll(sql`mapped_at = ${later}`);

    const rows = await harness.exec("SELECT mapped_at FROM guarded_stamps WHERE id = 1");
    expect(Number(rows[0]!.mapped_at)).toBe(later.getTime());
  });

  test("binds as that Unix time in an upsert's onDuplicate fragment", async () => {
    await stamps().upsert(
      { id: 1, milliseconds: day },
      { onDuplicate: { mappedAt: sql`${later}` } },
    );

    const rows = await harness.exec("SELECT mapped_at FROM guarded_stamps WHERE id = 1");
    expect(Number(rows[0]!.mapped_at)).toBe(later.getTime());
  });

  test("an invalid Date throws RangeError rather than binding", async () => {
    const invalid = new Date("not a date");

    await expect(
      stamps()
        .where({ id: 1 })
        .updateAll(sql`mapped_at = ${invalid}`),
    ).rejects.toThrow(RangeError);
    const rows = await harness.exec("SELECT mapped_at FROM guarded_stamps WHERE id = 1");
    expect(rows[0]!.mapped_at).toBeNull();
  });

  test("is refused beside a column kept another way, saying how each is held", () => {
    const refusal = (attribute: string, storage: string) =>
      new TypeError(
        `Stamp: a Date beside "${attribute}", which is stored as ${storage}, is bound as unixMilliseconds. Use column("${attribute}").value(…) for it.`,
      );

    expect(() => stamps().where(sql`${column("iso")} > ${day}`)).toThrow(
      refusal("iso", "ISO text"),
    );
    expect(() => stamps().where(sql`${column("seconds")} > ${day}`)).toThrow(
      refusal("seconds", "unixSeconds"),
    );
  });

  test.each([
    ["iso", "date"],
    ["milliseconds", "time"],
    ["mappedAt", "string"],
    ["seconds", "integer"],
  ])("is refused beside %s, held as %s, since it isn't a datetime", (attribute, type) => {
    const article = type === "integer" ? "an" : "a";
    const readings = harness.connect().model(Reading);

    expect(() => readings.where(sql`${column(attribute)} >= ${day}`)).toThrow(
      new TypeError(
        `Reading: a Date beside "${attribute}", which is ${article} ${type} attribute, is bound as unixMilliseconds. Use column("${attribute}").value(…) for it.`,
      ),
    );
  });

  test("column(…).value(…) binds a Date as its attribute keeps it, not as the schema says", async () => {
    await harness.exec("UPDATE guarded_stamps SET seconds = ? WHERE id = 2", [
      Math.floor(later.getTime() / 1000),
    ]);

    expect(await idsWhere(sql`${column("seconds")} = ${column("seconds").value(later)}`)).toEqual([
      2,
    ]);
  });
});
