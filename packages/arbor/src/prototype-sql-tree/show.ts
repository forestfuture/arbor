// PROTOTYPE (#660), never merged: prints sample insert and upsert trees through each writer. Run with `vpx packages/arbor/src/prototype-sql-tree/show.ts`.
import { mysqlWriter } from "./mysql-writer.ts";
import { postgresWriter } from "./postgres-writer.ts";
import { sqliteWriter } from "./sqlite-writer.ts";
import { type Insert, param } from "./tree.ts";

const samples: Record<string, Insert> = {
  "a record's save, returning its row": {
    kind: "insert",
    table: "posts",
    columns: ["title", "user_id"],
    rows: { kind: "values", values: [param("Hello"), param(7)] },
    returning: { kind: "row" },
  },
  "insertAll, skipping duplicates": {
    kind: "insert",
    table: "posts",
    columns: ["title", "user_id"],
    rows: { kind: "jsonRows", json: param('[["A",7],["B",7]]'), cells: ["plain", "plain"] },
    conflict: { kind: "skip" },
    returning: { kind: "columns", columns: ["id"] },
  },
  "user.posts().upsertAll, touching updatedAt, owned by the user": {
    kind: "insert",
    table: "posts",
    columns: ["slug", "title", "meta", "user_id", "updated_at"],
    rows: {
      kind: "jsonRows",
      json: param('[["a","A","{}",7,"2026-11-29"]]'),
      cells: ["plain", "plain", "json", "plain", "plain"],
    },
    conflict: {
      kind: "update",
      target: ["slug"],
      sets: [
        { column: "title", value: { kind: "incoming", column: "title" }, isJson: false },
        { column: "meta", value: { kind: "incoming", column: "meta" }, isJson: true },
      ],
      touch: "updated_at",
      ownedBy: ["user_id"],
    },
    returning: { kind: "columns", columns: ["id"] },
  },
  "upsert with onDuplicate: sql`${column('views')} + ${1}`": {
    kind: "insert",
    table: "posts",
    columns: ["slug", "views"],
    rows: { kind: "values", values: [param("a"), param(0)] },
    conflict: {
      kind: "update",
      target: ["slug"],
      sets: [
        {
          column: "views",
          value: {
            kind: "raw",
            parts: ["", { kind: "column", table: "posts", column: "views" }, " + ", param(1), ""],
          },
          isJson: false,
        },
      ],
      ownedBy: [],
    },
  },
};

for (const [name, tree] of Object.entries(samples)) {
  console.log(`\n=== ${name}\n${JSON.stringify(tree)}`);
  for (const [writer, write] of [
    ["SQLite  ", sqliteWriter],
    ["Postgres", postgresWriter],
    ["MySQL   ", mysqlWriter],
  ] as const) {
    const { sql, params, ...rest } = write.write(tree);
    console.log(
      `\n${writer} ${sql}\n         params ${JSON.stringify(params)} ${JSON.stringify(rest)}`,
    );
  }
}
