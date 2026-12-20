import { beforeAll, describe, expect, test } from "vite-plus/test";
import type { GeneratedTable } from "../../../packages/arbor/cli/adapter.ts";
import { originNotes } from "../../../packages/arbor/cli/schema/origin.ts";
import { d1SchemaReader } from "../../support/d1-schema.ts";

const read = d1SchemaReader();

describe("notes for another tool's migrations", () => {
  let tables: GeneratedTable[] = [];
  beforeAll(async () => {
    const result = await read([
      `CREATE TABLE posts (
        id INTEGER PRIMARY KEY,
        title TEXT,
        metadata TEXT,
        published_at INTEGER,
        created_at DATETIME,
        "updatedAt" INTEGER,
        "payloadJson" TEXT,
        data TEXT,
        config TEXT
      );`,
    ]);
    tables = result.ok ? result.tables : [];
  });

  test("the tool, then each column to check: numeric timestamps, and JSON in plain TEXT, named either way", () => {
    expect(originNotes("Drizzle", tables, [])).toEqual([
      "these migrations look like Drizzle's. Some columns may convert to the wrong type and fail when read, especially numeric timestamps: check the generated types (https://arbor.forestfuture.dev/migrate-from-drizzle#checking-the-generated-attributes)",
      'posts.metadata: read as a string; if it holds JSON, override it as "json" in its Model',
      'posts.published_at: read as an integer; if it holds a Unix timestamp, override it in its Model as { type: "datetime", storage: "unixSeconds" ("timestamp") or "unixMilliseconds" ("timestamp_ms") }',
      'posts.updatedAt: read as an integer; if it holds a Unix timestamp, override it in its Model as { type: "datetime", storage: "unixSeconds" ("timestamp") or "unixMilliseconds" ("timestamp_ms") }',
      'posts.payloadJson: read as a string; if it holds JSON, override it as "json" in its Model',
    ]);
  });

  test("for Prisma, the first note links the Migrate from Prisma page", () => {
    expect(originNotes("Prisma", tables, [])[0]).toBe(
      "these migrations look like Prisma's. Some columns may convert to the wrong type and fail when read, especially numeric timestamps: check the generated types (https://arbor.forestfuture.dev/migrate-from-prisma#checking-the-generated-attributes)",
    );
  });

  test("for Prisma, an integer timestamp's note doesn't name Drizzle's modes", () => {
    expect(originNotes("Prisma", tables, [])).toContain(
      'posts.published_at: read as an integer; if it holds a Unix timestamp, override it in its Model as { type: "datetime", storage: "unixSeconds" or "unixMilliseconds" }',
    );
  });

  test("for Prisma, a DATETIME column gets no note, since Prisma writes it as ISO text", () => {
    expect(originNotes("Prisma", tables, []).join("\n")).not.toContain("created_at");
  });

  test("a column with an expression default, as Drizzle writes for a timestamp, converts and is noted", async () => {
    const stamped = await read([
      `CREATE TABLE posts (
        id INTEGER PRIMARY KEY,
        created_at INTEGER DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
        published_at INTEGER
      );`,
    ]);

    expect(stamped.ok && stamped.tables[0]?.attributes).toMatchObject({
      createdAt: { type: "integer", null: false },
      publishedAt: { type: "integer" },
    });
    expect(originNotes("Drizzle", stamped.ok ? stamped.tables : [], [])).toHaveLength(3);
  });

  test("a datetime defaulting to SQLite's date text is noted, naming the two forms and the guide (#143)", () => {
    expect(originNotes("Prisma", tables, ["posts.created_at"])).toContain(
      "posts.created_at: its default writes the database's own date text (2026-10-12 06:38:30), where Arbor writes ISO text (2026-10-12T06:38:30.000Z), and the two sort apart as text, so range conditions can misplace values within a day: https://arbor.forestfuture.dev/migrate-from-prisma#comparing-dates-in-two-forms",
    );
  });

  test("Drizzle's migrations get the date text note (#143)", () => {
    expect(originNotes("Drizzle", tables, ["posts.created_at"]).join("\n")).toContain(
      "posts.created_at: its default writes the database's own date text",
    );
  });

  test("without a recognised tool there's no date text note, since it's a hint (#143)", () => {
    expect(originNotes(undefined, tables, ["posts.created_at"])).toEqual([]);
  });

  test("none for Wrangler's own migrations", () => {
    expect(originNotes(undefined, tables, [])).toEqual([]);
  });
});
