// Models linked by two attributes (#1011), and the tables and rows the conformance suite reads them from.
import { belongsTo, hasMany, hasOne, Model } from "../../packages/arbor/src/index.ts";
import { datetimeColumn } from "./composite-orders.ts";
import type { Harness } from "./harness.ts";

const byOrder = { foreignKey: ["shopId", "orderId"] } as const;

/** Each shop numbers its orders from 1, so an id alone names several. */
export class Order extends Model.define({
  shopId: { type: "integer", null: false },
  id: { type: "integer", null: false },
  itemsCount: { type: "integer", null: false, default: () => 0 },
  updatedAt: "datetime",
}) {
  static table = "orders";
  static primaryKey = ["shopId", "id"] as const;

  lineItems = hasMany(LineItem, byOrder);
  firstItem = hasOne(LineItem, byOrder);
  products = hasMany(Product, { through: "lineItems" });
  firstProduct = hasOne(Product, { through: "firstItem", source: "product" });
}

/** A product of one shop, by a code another shop may use too. */
export class Product extends Model.define({
  shopId: { type: "integer", null: false },
  code: { type: "string", null: false },
  title: { type: "string", null: false },
}) {
  static table = "products";
  static primaryKey = ["shopId", "code"] as const;
}

let lastId = 100;

/** An item of an order, or of none yet: its shop stays, and its order's number may be null. */
export class LineItem extends Model.define({
  id: { type: "integer", null: false, default: () => (lastId += 1) },
  shopId: { type: "integer", null: false },
  orderId: "integer",
  productCode: "string",
  name: { type: "string", null: false, default: () => "New" },
}) {
  static table = "line_items";

  order = belongsTo(Order, { ...byOrder, optional: true });
  product = belongsTo(Product, { foreignKey: ["shopId", "productCode"], optional: true });
}

const tables = ["line_items", "orders", "products"];

/** Makes `orders`, `products` and `line_items` on an empty harness. */
export async function createLinkTables(harness: Harness): Promise<void> {
  for (const sql of [
    `CREATE TABLE orders (shop_id INTEGER NOT NULL, id INTEGER NOT NULL, items_count INTEGER NOT NULL, updated_at ${datetimeColumn()}, PRIMARY KEY (shop_id, id))`,
    "CREATE TABLE products (shop_id INTEGER NOT NULL, code VARCHAR(20) NOT NULL, title VARCHAR(20) NOT NULL, PRIMARY KEY (shop_id, code))",
    "CREATE TABLE line_items (id INTEGER NOT NULL PRIMARY KEY, shop_id INTEGER NOT NULL, order_id INTEGER, product_code VARCHAR(20), name VARCHAR(20) NOT NULL)",
  ]) {
    await harness.exec(sql);
  }
}

/** Empties the tables `createLinkTables` made. */
export async function clearLinkTables(harness: Harness): Promise<void> {
  for (const table of tables) await harness.exec(`DELETE FROM ${table}`);
}

/**
 * Two shops' orders and products, the same ids and codes in each, and their items: shop 1's order
 * 1 has Ink and Nib, shop 2's has Pen, and Loose has a shop and no order.
 */
export async function seedLinks(harness: Harness): Promise<void> {
  for (const key of [
    [1, 1],
    [1, 2],
    [2, 1],
    [2, 2],
  ]) {
    await harness.exec("INSERT INTO orders (shop_id, id, items_count) VALUES (?, ?, 0)", key);
  }
  // Through the Model: the harness seeds only tables with an `id`.
  await harness
    .connect()
    .model(Product)
    .insertAll([
      { shopId: 1, code: "a", title: "Ink 1" },
      { shopId: 1, code: "b", title: "Nib 1" },
      { shopId: 2, code: "a", title: "Pen 2" },
    ]);
  for (const item of [
    [1, 1, 1, "a", "Ink"],
    [2, 1, 1, "b", "Nib"],
    [3, 2, 1, "a", "Pen"],
    [4, 1, null, null, "Loose"],
  ]) {
    await harness.exec(
      "INSERT INTO line_items (id, shop_id, order_id, product_code, name) VALUES (?, ?, ?, ?, ?)",
      item,
    );
  }
}

/** Each line item's row as `name shop:order`, in name order, read past the library. */
export async function lineItemRows(harness: Harness): Promise<string[]> {
  const rows = await harness.exec("SELECT name, shop_id, order_id FROM line_items ORDER BY name");
  return rows.map(({ name, shop_id: shop, order_id: order }) => {
    const number = order === null ? "none" : Number(order);
    return `${String(name)} ${Number(shop)}:${number}`;
  });
}

/** Each order's row as `shop:id count`, in key order, read past the library. */
export async function orderCounts(harness: Harness): Promise<string[]> {
  const rows = await harness.exec(
    "SELECT shop_id, id, items_count FROM orders ORDER BY shop_id, id",
  );
  return rows.map(
    (row) => `${Number(row["shop_id"])}:${Number(row["id"])} ${Number(row["items_count"])}`,
  );
}
