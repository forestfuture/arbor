// An app on the built package under Bun, for tests/bun/built-package.test.ts: its Models find their SQLite file from DATABASE_URL through the /sqlite entry's default driver, node:sqlite, and it prints what each step did as JSON.
import { DatabaseSync } from "node:sqlite";
import { batch, Model, RecordNotUnique } from "@forestfuture/arbor";
import { sqlite } from "@forestfuture/arbor/sqlite";

abstract class ApplicationRecord extends Model {
  static override schema = { adapter: sqlite({ binding: "DATABASE_URL" }), tables: {} };
}

class Product extends ApplicationRecord.define({
  id: { type: "integer", null: false },
  title: { type: "string", null: false },
}) {
  static override table = "products";
}

/** Whether `run` failed with RecordNotUnique: a unique key's failure, as the library reads it. */
async function isRefusedAsNotUnique(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return false;
  } catch (error) {
    return error instanceof RecordNotUnique;
  }
}

/** What a create, a find, two batches and a unique key's failure did. */
async function smoke() {
  const own = new DatabaseSync(process.env["DATABASE_URL"]!);
  own.exec("CREATE TABLE products (id INTEGER PRIMARY KEY, title TEXT NOT NULL UNIQUE)");

  const lamp = await Product.create({ title: "Lamp" });
  const found = (await Product.find(lamp.id)).title;

  const committed = await batch((b) => [
    b.insert(Product, { title: "Desk" }),
    b.insert(Product, { title: "Chair" }),
  ]);
  // The second insert breaks the unique key, so the first isn't written either.
  const batchRefused = await isRefusedAsNotUnique(() =>
    batch((b) => [b.insert(Product, { title: "Shelf" }), b.insert(Product, { title: "Lamp" })]),
  );
  const createRefused = await isRefusedAsNotUnique(() => Product.create({ title: "Lamp" }));

  return {
    bun: process.versions["bun"],
    found,
    committed: committed.length,
    batchRefused,
    createRefused,
    titles: (await Product.order({ id: "asc" }).toArray()).map((product) => product.title),
  };
}

try {
  console.log(JSON.stringify(await smoke()));
} catch (error) {
  console.log(JSON.stringify({ error: String(error) }));
}
