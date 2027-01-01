// An app on the built package under Bun, for tests/bun/built-package.test.ts: its Models find their SQLite file from DATABASE_URL through the /sqlite entry's default driver, node:sqlite, and it prints what each step did as JSON.
import { DatabaseSync } from "node:sqlite";
import { batch, Model } from "@forestfuture/arbor";
import { sqlite } from "@forestfuture/arbor/sqlite";
import { isRefusedAsNotUnique } from "./refusals.ts";

abstract class ApplicationRecord extends Model {
  static override schema = { adapter: sqlite({ binding: "DATABASE_URL" }), tables: {} };
}

class Product extends ApplicationRecord.define({
  id: { type: "integer", null: false },
  title: { type: "string", null: false },
}) {
  static override table = "products";
}

/** Encrypted under ARBOR_ENCRYPTION_KEY, from process.env. */
class Contact extends ApplicationRecord.define({
  id: { type: "integer", null: false },
  email: { type: "string", encrypted: { deterministic: true } },
  ssn: { type: "string", encrypted: true },
}) {
  static override table = "contacts";
}

/** What a create, a find, two batches and a unique key's failure did. */
async function smoke() {
  const own = new DatabaseSync(process.env["DATABASE_URL"]!);
  own.exec("CREATE TABLE products (id INTEGER PRIMARY KEY, title TEXT NOT NULL UNIQUE)");

  own.exec("CREATE TABLE contacts (id INTEGER PRIMARY KEY, email TEXT, ssn TEXT)");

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

  await Contact.create({ email: "jane@example.com", ssn: "123-45-6789" });
  const contact = await Contact.findByOrThrow({ email: "jane@example.com" });

  return {
    bun: process.versions["bun"],
    found,
    committed: committed.length,
    batchRefused,
    createRefused,
    ssn: contact.ssn,
    storedContact: JSON.stringify(own.prepare("SELECT email, ssn FROM contacts").all()),
    titles: (await Product.order({ id: "asc" }).toArray()).map((product) => product.title),
  };
}

try {
  console.log(JSON.stringify(await smoke()));
} catch (error) {
  console.log(JSON.stringify({ error: String(error) }));
}
