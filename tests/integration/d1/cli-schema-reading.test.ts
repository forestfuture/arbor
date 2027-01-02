import { describe, expect, test } from "vite-plus/test";
import { fingerprintOf } from "../../../packages/arbor/cli/schema/render.ts";
import { migrationFor } from "../../../packages/arbor/cli/sqlite/migration.ts";
import { parseColumns } from "../../../packages/arbor/cli/generate/columns.ts";
import { d1SchemaReader } from "../../support/d1-schema.ts";

const read = d1SchemaReader();

/** The tables a local D1 has once these migrations are applied, as the schema command reads them. */
async function tables(...sql: string[]) {
  const result = await read(sql);
  if (!result.ok) throw new Error(result.errors.join("\n"));
  return result;
}

/** Columns as the generators' syntax gives them, or the errors joined. */
function columns(...args: string[]) {
  const result = parseColumns(args);
  if (!result.ok) throw new Error(result.errors.join("\n"));
  return result.columns;
}

async function attributes(sql: string) {
  return (await tables(sql)).tables[0]!.attributes;
}

describe("a migrated D1's tables, read as table schemas", () => {
  test("declared types decide each attribute's type", async () => {
    expect(
      await attributes(`CREATE TABLE things (
        id INTEGER PRIMARY KEY, a INTEGER, b INT, c BIGINT, d TEXT, e VARCHAR(40), f CHAR(2),
        g REAL, h FLOAT, i DOUBLE, j BOOLEAN, k DATETIME, l TIMESTAMP, m DATE, n JSON, o BLOB,
        p NUMERIC, q DECIMAL(10, 2), r TIME
      )`),
    ).toMatchObject({
      a: { type: "integer" },
      b: { type: "integer" },
      c: { type: "integer" },
      d: { type: "string" },
      e: { type: "string" },
      f: { type: "string" },
      g: { type: "real" },
      h: { type: "real" },
      i: { type: "real" },
      j: { type: "boolean" },
      k: { type: "datetime" },
      l: { type: "datetime" },
      m: { type: "date" },
      n: { type: "json" },
      o: { type: "binary" },
      p: { type: "decimal" },
      q: { type: "decimal" },
      r: { type: "time" },
    });
  });

  test("a column named __proto__ is an attribute of that name, not dropped", async () => {
    const read = await attributes(`CREATE TABLE things (id INTEGER PRIMARY KEY, "__proto__" TEXT)`);

    expect(Object.keys(read)).toEqual(["id", "__proto__"]);
    expect(read["__proto__"]).toMatchObject({ type: "string" });
  });

  test("a TEXT column checked with json_valid is json, as D1 stores JSON in TEXT", async () => {
    expect(
      await attributes(`CREATE TABLE things (
        id INTEGER PRIMARY KEY,
        settings TEXT CHECK (json_valid(settings)),
        meta TEXT,
        CHECK (json_valid("meta"))
      )`),
    ).toMatchObject({ settings: { type: "json" }, meta: { type: "json" } });
  });

  test("a TEXT column checked IN a list of strings is a generated enum, without methods (#64)", async () => {
    expect(
      (
        await attributes(`CREATE TABLE posts (
        id INTEGER PRIMARY KEY,
        status TEXT NOT NULL CHECK (status IN ('draft', 'published'))
      )`)
      ).status,
    ).toEqual({
      type: "string",
      null: false,
      enum: ["draft", "published"],
      scopes: false,
      instanceMethods: false,
    });
  });

  test("a generated enum's CHECK may be the table's, quote its column, let NULL through, or repeat a name (#64)", async () => {
    const names = ["draft", "published"];
    const generated = { type: "string", enum: names, scopes: false, instanceMethods: false };

    expect(
      await attributes(`CREATE TABLE posts (
        id INTEGER PRIMARY KEY, a TEXT, b TEXT, c TEXT, d TEXT, e TEXT, f TEXT,
        CHECK (a IN ('draft', 'published')),
        CONSTRAINT b_named check ("b" in ('draft','published')),
        CHECK ([c] IN ('draft', 'published')),
        CHECK (d IS NULL OR d IN ('draft', 'published')),
        CHECK (e IN ('draft', 'published') OR e IS NULL),
        CHECK (F IN ('draft', 'published', 'draft'))
      )`),
    ).toMatchObject({
      a: generated,
      b: generated,
      c: generated,
      d: generated,
      e: generated,
      f: generated,
    });
  });

  test("any other CHECK leaves its column as it was: NOT IN, more conditions, numbers, two lists (#64)", async () => {
    const result = await attributes(`CREATE TABLE posts (
      id INTEGER PRIMARY KEY,
      a TEXT CHECK (a NOT IN ('x')),
      b TEXT CHECK (b IN ('x', 'y') AND length(b) > 0),
      c TEXT CHECK (c IN ('x', 1)),
      d INTEGER CHECK (d IN (0, 1)),
      e INTEGER CHECK (e IN ('1', '2')),
      f TEXT CHECK (f IN ('x', 'y')) CHECK (f IN ('x')),
      g TEXT,
      h TEXT,
      CHECK (g IS NULL OR h IN ('x'))
    )`);

    expect(result).toEqual({
      id: { type: "integer", null: false },
      a: { type: "string" },
      b: { type: "string" },
      c: { type: "string" },
      d: { type: "integer" },
      e: { type: "integer" },
      f: { type: "string" },
      g: { type: "string" },
      h: { type: "string" },
    });
  });

  test("a CHECK in a SQL comment isn't read (#64)", async () => {
    expect(
      await attributes(`CREATE TABLE posts (
        id INTEGER PRIMARY KEY,
        a TEXT, -- CHECK (a IN ('x', 'y'))
        b TEXT /* CHECK (b IN ('x', 'y')) */
      )`),
    ).toEqual({
      id: { type: "integer", null: false },
      a: { type: "string" },
      b: { type: "string" },
    });
  });

  test("a json_valid check in a SQL comment isn't read (#389)", async () => {
    expect(
      await attributes(`CREATE TABLE posts (
        id INTEGER PRIMARY KEY,
        a TEXT, -- CHECK (json_valid(a))
        b TEXT /* CHECK (json_valid(b)) */,
        c TEXT CHECK (json_valid(c))
      )`),
    ).toMatchObject({ a: { type: "string" }, b: { type: "string" }, c: { type: "json" } });
  });

  test("a name quoted with [] or `` that holds ' or -- doesn't hide or reveal a CHECK (#64)", async () => {
    expect(
      await attributes(`CREATE TABLE posts (
        id INTEGER PRIMARY KEY,
        [it's] TEXT, -- CHECK (s IN ('z', 'q'))
        s TEXT,
        \`x--y\` TEXT,
        t TEXT CHECK (t IN ('a', 'b'))
      )`),
    ).toMatchObject({ s: { type: "string" }, t: { enum: ["a", "b"] } });
    expect(
      (
        await attributes(
          "CREATE TABLE p (id INTEGER PRIMARY KEY, [it's] TEXT, -- CHECK (s IN ('z'))\n s TEXT)",
        )
      ).s,
    ).toEqual({ type: "string" });
  });

  test("names refine only a plain TEXT or INTEGER: …_at is a datetime in TEXT, is_/has_ a boolean in INTEGER", async () => {
    const result = await tables(`CREATE TABLE things (
      id INTEGER PRIMARY KEY, published_at TEXT, synced_at INTEGER, is_active INTEGER,
      has_children INTEGER, archived_at DATETIME, is_label TEXT
    )`);

    expect(result.tables[0]!.attributes).toMatchObject({
      publishedAt: { type: "datetime" },
      syncedAt: { type: "integer" },
      isActive: { type: "boolean" },
      hasChildren: { type: "boolean" },
      archivedAt: { type: "datetime" },
      isLabel: { type: "string" },
    });
    expect(result.notes).toEqual([
      "things.is_active: INTEGER read as boolean, from its is_ name",
      "things.has_children: INTEGER read as boolean, from its has_ name",
    ]);
  });

  test("a datetime column with a number or an epoch function as its default is noted, naming storage (#73)", async () => {
    const result = await tables(`CREATE TABLE things (
      id INTEGER PRIMARY KEY,
      a DATETIME DEFAULT 0,
      b TIMESTAMP DEFAULT (unixepoch()),
      c DATETIME DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)),
      d DATETIME DEFAULT CURRENT_TIMESTAMP,
      e DATETIME DEFAULT '2026-01-02T03:04:05Z'
    )`);
    const override =
      'override it in its Model as { type: "datetime", storage: "unixSeconds" or "unixMilliseconds" }';

    expect(result.notes).toEqual([
      `things.a: a datetime with a number as its default; if it holds a Unix time, ${override}`,
      `things.b: a datetime with a number as its default; if it holds a Unix time, ${override}`,
      `things.c: a datetime with a number as its default; if it holds a Unix time, ${override}`,
    ]);
  });

  test("a datetime whose default is SQLite's own date text is listed beside the tables (#143)", async () => {
    const result = await tables(`CREATE TABLE things (
      id INTEGER PRIMARY KEY,
      a DATETIME DEFAULT CURRENT_TIMESTAMP,
      b TIMESTAMP DEFAULT (datetime('now')),
      c DATETIME DEFAULT '2026-01-02T03:04:05Z',
      d DATETIME,
      e TEXT DEFAULT CURRENT_TIMESTAMP,
      f_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);

    // f_at is a datetime by its name, so it counts; e is plain text, so it doesn't.
    expect(result.textDates).toEqual(["things.a", "things.b", "things.f_at"]);
  });

  test("listing them leaves the tables and the schema's fingerprint as they were (#143)", async () => {
    const plain = await tables(`CREATE TABLE things (id INTEGER PRIMARY KEY, a DATETIME)`);
    const defaulted = await tables(
      `CREATE TABLE things (id INTEGER PRIMARY KEY, a DATETIME DEFAULT CURRENT_TIMESTAMP)`,
    );

    expect(defaulted.tables).toEqual(plain.tables);
    const adapter = { factory: "d1", from: "@forestfuture/arbor/d1" };
    const schema = (tables: typeof plain.tables) => ({
      adapter,
      tables,
      binding: "DB",
      models: [],
    });
    expect(fingerprintOf(schema(defaulted.tables))).toBe(fingerprintOf(schema(plain.tables)));
  });

  test("NOT NULL columns and the primary key are null: false", async () => {
    expect(
      await attributes("CREATE TABLE things (id INTEGER PRIMARY KEY, a TEXT NOT NULL, b TEXT)"),
    ).toEqual({
      id: { type: "integer", null: false },
      a: { type: "string", null: false },
      b: { type: "string" },
    });
  });

  test("a BLOB's default stays with D1: a spec has no literal for bytes (#20)", async () => {
    const { i, j } = await attributes(
      "CREATE TABLE things (id INTEGER PRIMARY KEY, i BLOB DEFAULT '[1]', j BLOB DEFAULT x'00')",
    );

    expect([i, j]).toEqual([{ type: "binary" }, { type: "binary" }]);
  });

  test("a TEXT primary key is generated in code; an INTEGER one is left to D1", async () => {
    expect((await attributes("CREATE TABLE things (id TEXT PRIMARY KEY)")).id).toEqual({
      type: "string",
      null: false,
      generateId: true,
    });
    expect((await attributes("CREATE TABLE things (id INTEGER PRIMARY KEY)")).id).toEqual({
      type: "integer",
      null: false,
    });
  });

  test("the primary key needn't be called id", async () => {
    const [table] = (await tables("CREATE TABLE things (code TEXT PRIMARY KEY, name TEXT)")).tables;

    expect(table!.primaryKey).toBe("code");
  });

  test("the primary key is its attribute's name, where its column's is another", async () => {
    const [table] = (await tables("CREATE TABLE things (thing_code TEXT PRIMARY KEY)")).tables;

    expect(table!.primaryKey).toBe("thingCode");
  });

  test("simple literal defaults are copied, so new records show them; expressions stay with D1", async () => {
    expect(
      await attributes(`CREATE TABLE things (
        id INTEGER PRIMARY KEY, a INTEGER DEFAULT 3, b REAL DEFAULT -1.5, c TEXT DEFAULT 'it''s',
        d BOOLEAN DEFAULT TRUE, e BOOLEAN NOT NULL DEFAULT 0, f TEXT DEFAULT CURRENT_TIMESTAMP,
        g INTEGER DEFAULT (1 + 1), h TEXT DEFAULT NULL
      )`),
    ).toMatchObject({
      a: { default: { literal: 3 } },
      b: { default: { literal: -1.5 } },
      c: { default: { literal: "it's" } },
      d: { default: { literal: true } },
      e: { default: { literal: false } },
      f: { type: "string" },
      g: { type: "integer" },
      h: { type: "string" },
    });
    const plain = await attributes(
      "CREATE TABLE things (id INTEGER PRIMARY KEY, f TEXT DEFAULT CURRENT_TIMESTAMP)",
    );
    expect(plain.f).not.toHaveProperty("default");
  });

  test("a declared type's size may span lines (#404)", async () => {
    expect(
      (await attributes("CREATE TABLE things (id INTEGER PRIMARY KEY, price DECIMAL(10,\n 2))"))
        .price,
    ).toEqual({ type: "decimal", precision: 10, scale: 2 });
  });

  test("a decimal's size gives its precision and scale (#398)", async () => {
    expect(
      await attributes(
        "CREATE TABLE things (id INTEGER PRIMARY KEY, a DECIMAL(10, 2), b NUMERIC(6))",
      ),
    ).toMatchObject({
      a: { type: "decimal", precision: 10, scale: 2 },
      b: { type: "decimal", precision: 6 },
    });
  });

  test("a bare decimal, or one whose size no NUMERIC(p, s) has, gets no precision or scale (#398)", async () => {
    expect(
      await attributes(`CREATE TABLE things (
        id INTEGER PRIMARY KEY, c DECIMAL, d NUMERIC(2, 5), e DECIMAL(10.5),
        f DECIMAL(99999999999999999999), g NUMERIC(0)
      )`),
    ).toEqual({
      id: { type: "integer", null: false },
      c: { type: "decimal" },
      d: { type: "decimal" },
      e: { type: "decimal" },
      f: { type: "decimal" },
      g: { type: "decimal" },
    });
  });

  test("a sized decimal's default is rounded to its scale (#398)", async () => {
    expect(
      (
        await attributes(
          "CREATE TABLE things (id INTEGER PRIMARY KEY, a DECIMAL(10, 2) DEFAULT 1.555)",
        )
      ).a,
    ).toEqual({ type: "decimal", precision: 10, scale: 2, default: { literal: "1.56" } });
  });

  test("a sized decimal's default past its precision is left to D1 (#398)", async () => {
    expect(
      (
        await attributes(
          "CREATE TABLE things (id INTEGER PRIMARY KEY, b DECIMAL(4, 2) DEFAULT 123.4)",
        )
      ).b,
    ).toEqual({ type: "decimal", precision: 4, scale: 2 });
  });

  test("a decimal's, a date's and a time's literal defaults are copied in their one form (#391)", async () => {
    expect(
      await attributes(`CREATE TABLE things (
        id INTEGER PRIMARY KEY, a DECIMAL DEFAULT 1.50, b DECIMAL DEFAULT '0.10', c DATE DEFAULT '2026-01-02',
        d TIME DEFAULT '09:30', e DATE DEFAULT CURRENT_DATE, f TIME DEFAULT CURRENT_TIME,
        g DATE DEFAULT '2026-02-30', h DECIMAL DEFAULT 'abc'
      )`),
    ).toEqual({
      id: { type: "integer", null: false },
      a: { type: "decimal", default: { literal: "1.5" } },
      b: { type: "decimal", default: { literal: "0.1" } },
      c: { type: "date", default: { literal: "2026-01-02" } },
      d: { type: "time", default: { literal: "09:30:00" } },
      e: { type: "date" },
      f: { type: "time" },
      g: { type: "date" },
      h: { type: "decimal" },
    });
  });

  test("attributes are camelCase; a column whose name doesn't round-trip keeps it", async () => {
    expect(
      await attributes(
        "CREATE TABLE things (id INTEGER PRIMARY KEY, price_cents INTEGER, htmlURL TEXT)",
      ),
    ).toEqual({
      id: { type: "integer", null: false },
      priceCents: { type: "integer" },
      htmlURL: { type: "string", column: "htmlURL" },
    });
  });

  test("a foreign key without a declared type takes the referenced column's type", async () => {
    const result = await tables(
      "CREATE TABLE users (id TEXT PRIMARY KEY)",
      "CREATE TABLE posts (id INTEGER PRIMARY KEY, user_id REFERENCES users (id) NOT NULL)",
    );

    expect(result.tables.find((table) => table.name === "posts")!.attributes.userId).toEqual({
      type: "string",
      null: false,
    });
  });

  test("the migrations it has applied, as Wrangler's table records them, in the order applied", async () => {
    const result = await tables(
      "CREATE TABLE users (id INTEGER PRIMARY KEY)",
      `CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE);
        INSERT INTO d1_migrations (id, name) VALUES (2, '10_add_bio.sql'), (1, '9_create_users.sql')`,
    );

    expect(result.applied).toEqual(["9_create_users.sql", "10_add_bio.sql"]);
  });

  test("none applied, with no migrations table yet", async () => {
    expect((await tables("CREATE TABLE users (id INTEGER PRIMARY KEY)")).applied).toEqual([]);
  });

  test("SQLite's, Cloudflare's and the migrations' own tables, and views, are left out", async () => {
    const result = await read(
      [
        `CREATE TABLE things (id INTEGER PRIMARY KEY);
          CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY, name TEXT);
          CREATE TABLE seen (id INTEGER PRIMARY KEY, name TEXT);
          CREATE VIEW recent AS SELECT * FROM things;`,
      ],
      "seen",
    );

    expect(result.ok && result.tables.map((table) => table.name)).toEqual([
      "d1_migrations",
      "things",
    ]);
  });

  test("a composite primary key is its attributes, in the key's order", async () => {
    const result = await tables(
      "CREATE TABLE orders (id INTEGER NOT NULL, note TEXT, shop_id INTEGER NOT NULL, PRIMARY KEY (shop_id, id))",
    );

    expect(result.tables[0]!.primaryKey).toEqual(["shopId", "id"]);
    expect(result.tables[0]!.attributes).toEqual({
      id: { type: "integer", null: false },
      note: { type: "string" },
      shopId: { type: "integer", null: false },
    });
    expect(result.notes).toEqual([]);
  });

  test("only a composite key's id is generated in code", async () => {
    expect(
      await attributes(
        "CREATE TABLE orders (shop_id TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (shop_id, id))",
      ),
    ).toEqual({
      shopId: { type: "string", null: false },
      id: { type: "string", null: false, generateId: true },
    });
  });

  test("a composite key's columns that allow NULL are noted, as SQLite keeps NULLs in them", async () => {
    const { notes } = await tables(
      "CREATE TABLE taggings (article_id TEXT, tag_id INTEGER, at DATE NOT NULL, PRIMARY KEY (article_id, tag_id, at))",
    );

    expect(notes).toEqual([
      "taggings: its primary key's article_id and tag_id allow NULL, which SQLite doesn't keep unique; make them NOT NULL",
    ]);
  });

  test("a composite key's columns in a table without rowids never allow NULL", async () => {
    const { notes } = await tables(
      "CREATE TABLE taggings (article_id TEXT, tag_id INTEGER, PRIMARY KEY (article_id, tag_id)) WITHOUT ROWID",
    );

    expect(notes).toEqual([]);
  });

  test("foreign keys that name no column take each of the parent's key's types", async () => {
    const { tables: read } = await tables(
      "CREATE TABLE orders (id INTEGER NOT NULL, shop_code TEXT NOT NULL, PRIMARY KEY (shop_code, id))",
      "CREATE TABLE lines (id INTEGER PRIMARY KEY, shop_code, order_id, FOREIGN KEY (shop_code, order_id) REFERENCES orders)",
    );

    expect(read[0]!.attributes).toMatchObject({
      shopCode: { type: "string" },
      orderId: { type: "integer" },
    });
  });

  test("virtual tables, and the shadow tables SQLite keeps for them, are left out", async () => {
    const result = await tables(
      "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)",
      "CREATE VIRTUAL TABLE notes_search USING fts5(body)",
    );

    expect(result.tables.map((table) => table.name)).toEqual(["notes"]);
  });

  test("a foreign key that names no column takes the parent's primary key's type", async () => {
    const result = await tables(
      "CREATE TABLE orgs (oid INTEGER PRIMARY KEY)",
      "CREATE TABLE teams (id INTEGER PRIMARY KEY, org_id REFERENCES orgs)",
    );

    expect(result.tables.find((table) => table.name === "teams")!.attributes.orgId).toEqual({
      type: "integer",
    });
  });

  test("names refine only a column declared exactly TEXT or INTEGER", async () => {
    const result = await tables(`CREATE TABLE things (
      id INTEGER PRIMARY KEY, has_x BIGINT, seen_at VARCHAR(20), done_at, payload_at TEXT CHECK (json_valid(payload_at))
    )`);

    expect(result.tables[0]!.attributes).toMatchObject({
      hasX: { type: "integer" },
      seenAt: { type: "string" },
      doneAt: { type: "string" },
      payloadAt: { type: "json" },
    });
    expect(result.notes).toEqual([expect.stringContaining("things.done_at: has no declared type")]);
  });

  test("a column with no declared type, or one SQLite gives no affinity, is noted as a string (#159)", async () => {
    const result = await tables(`CREATE TABLE things (
      id INTEGER PRIMARY KEY, a, b UUID, c TEXT, d ANY, e BLOB_ISH, f TEXT CHECK (json_valid(f))
    )`);

    expect(result.notes).toEqual([
      "things.a: has no declared type, so it's read as a string; a number in it fails when the record loads, so override it in its Model with the type it holds",
      "things.b: is declared UUID, so it's read as a string; a number in it fails when the record loads, so override it in its Model with the type it holds",
      "things.d: is declared ANY, so it's read as a string; a number in it fails when the record loads, so override it in its Model with the type it holds",
      "things.e: is declared BLOB_ISH, so it's read as a string; a number in it fails when the record loads, so override it in its Model with the type it holds",
    ]);
  });

  test("a primary key's own literal default wins over a key generated in code", async () => {
    expect(
      (await attributes("CREATE TABLE things (code TEXT PRIMARY KEY DEFAULT 'main')")).code,
    ).toEqual({
      type: "string",
      null: false,
      default: { literal: "main" },
    });
  });

  test("defaults are copied for json and datetime columns, and large integers are left to D1", async () => {
    expect(
      await attributes(`CREATE TABLE things (
        id INTEGER PRIMARY KEY,
        settings TEXT DEFAULT '{"a":[1]}' CHECK (json_valid(settings)),
        tags JSON DEFAULT '[]',
        starts_at DATETIME DEFAULT '2026-01-01T00:00:00.000Z',
        big INTEGER DEFAULT 99999999999999999999,
        flag INTEGER DEFAULT TRUE
      )`),
    ).toMatchObject({
      settings: { default: { literal: { a: [1] } } },
      tags: { default: { literal: [] } },
      startsAt: { default: { date: "2026-01-01T00:00:00.000Z" } },
      big: { type: "integer" },
      flag: { default: { literal: 1 } },
    });
    expect(
      (
        await attributes(
          "CREATE TABLE things (id INTEGER PRIMARY KEY, big INTEGER DEFAULT 99999999999999999999)",
        )
      ).big,
    ).not.toHaveProperty("default");
  });

  test("a leading underscore stays, and json_valid finds quoted names", async () => {
    expect(
      await attributes(`CREATE TABLE things (
        id INTEGER PRIMARY KEY, _secret TEXT, "my col" TEXT CHECK (json_valid("my col"))
      )`),
    ).toMatchObject({ _secret: { type: "string" }, "my col": { type: "json" } });
  });

  test("tables are in plain character order, whatever the machine's locale", async () => {
    expect(
      (
        await tables(
          "CREATE TABLE a (id INTEGER PRIMARY KEY)",
          "CREATE TABLE B (id INTEGER PRIMARY KEY)",
          "CREATE TABLE _z (id INTEGER PRIMARY KEY)",
        )
      ).tables.map((table) => table.name),
    ).toEqual(["B", "_z", "a"]);
  });

  test("a table with no primary key, and names that would collide, are errors that say what to do", async () => {
    const result = await read([
      `CREATE TABLE logs (message TEXT);
        CREATE TABLE things (id INTEGER PRIMARY KEY, user_id INTEGER, userId INTEGER);
        CREATE TABLE line_items (id INTEGER PRIMARY KEY);
        CREATE TABLE "line-items" (id INTEGER PRIMARY KEY);`,
    ]);

    expect(result).toEqual({
      ok: false,
      errors: [
        "line-items and line_items would both be exported as lineItems; rename one of the tables",
        "logs: no primary key; Arbor needs one (id INTEGER PRIMARY KEY, or id TEXT PRIMARY KEY)",
        "things: columns user_id and userId would both be the attribute userId; rename one",
      ],
      applied: [],
    });
  });

  test("the SQL the generator writes reads back by the conventions", async () => {
    const generated = migrationFor(
      "CreateProducts",
      columns(
        "name:string!",
        "active:boolean!=false",
        "settings:json",
        "price:real=1.5",
        "photo:binary",
        "cost:decimal=0.10",
        "rate:decimal{5,3}",
        "startsOn:date=2026-01-02",
        "opensAt:time=09:00",
      ),
      new Map(),
      {},
    );
    const result = await read([generated.ok ? generated.sql : generated.error]);

    expect(result.ok && result.tables[0]!.attributes).toEqual({
      id: { type: "string", null: false, generateId: true },
      name: { type: "string", null: false },
      active: { type: "boolean", null: false, default: { literal: false } },
      settings: { type: "json" },
      price: { type: "real", default: { literal: 1.5 } },
      photo: { type: "binary" },
      cost: { type: "decimal", default: { literal: "0.1" } },
      rate: { type: "decimal", precision: 5, scale: 3 },
      startsOn: { type: "date", default: { literal: "2026-01-02" } },
      opensAt: { type: "time", default: { literal: "09:00:00" } },
      createdAt: { type: "datetime", null: false },
      updatedAt: { type: "datetime", null: false },
    });
  });
});

describe("a migrated D1's indexes, read for comparison (#749)", () => {
  test("each index has its columns in order and whether it's unique, by its name", async () => {
    const { indexes } = await tables(`CREATE TABLE sessions (
        id TEXT PRIMARY KEY, token TEXT UNIQUE, user_id TEXT, expires_at DATETIME
      );
      CREATE INDEX index_sessions_on_user_id ON sessions (user_id);
      CREATE UNIQUE INDEX by_user_and_expiry ON sessions (user_id, expires_at);`);

    expect(indexes).toEqual({
      sessions: [
        { name: "by_user_and_expiry", columns: ["user_id", "expires_at"], unique: true },
        { name: "index_sessions_on_user_id", columns: ["user_id"], unique: false },
        { name: "sqlite_autoindex_sessions_2", columns: ["token"], unique: true },
      ],
    });
  });

  test("a partial index, or one on an expression, isn't read", async () => {
    const { indexes } = await tables(`CREATE TABLE sessions (
        id TEXT PRIMARY KEY, token TEXT, expires_at DATETIME
      );
      CREATE INDEX live_tokens ON sessions (token) WHERE expires_at IS NOT NULL;
      CREATE INDEX lowered_tokens ON sessions (lower(token));`);

    expect(indexes).toEqual({ sessions: [] });
  });
});
