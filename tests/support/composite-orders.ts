// Models whose primary key spans two columns (#650), and the tables and rows the conformance suite reads them from.
import { Model } from "../../packages/arbor/src/index.ts";
import { providedAdapter, type Harness } from "./harness.ts";

/** Each shop numbers its orders from 1, so an id alone names several. */
export class Order extends Model.define({
  shopId: { type: "integer", null: false },
  id: { type: "integer", null: false },
  status: { type: "string", null: false, default: () => "open" },
  itemCount: { type: "integer", null: false, default: () => 0 },
}) {
  static table = "orders";
  static primaryKey = ["shopId", "id"] as const;
}

/** A key with no `id`, and of types JSON has no form of its own for. */
export class Reading extends Model.define({
  device: { type: "string", null: false },
  at: { type: "datetime", null: false },
  level: "integer",
}) {
  static table = "readings";
  static primaryKey = ["device", "at"] as const;
}

/** The column type each adapter's table holds a datetime in. */
export function datetimeColumn(): string {
  const adapter = providedAdapter();
  if (adapter === "pg") return "TIMESTAMPTZ";
  return adapter === "mysql" || adapter === "mariadb" ? "DATETIME(3)" : "TEXT";
}

/** The column type each adapter's table holds a boolean in. */
const booleanColumn = () => (providedAdapter() === "pg" ? "BOOLEAN" : "INTEGER");

/** Makes `orders`, `readings` and `statuses` on an empty harness. */
export async function createCompositeTables(harness: Harness): Promise<void> {
  await harness.exec(
    "CREATE TABLE orders (shop_id INTEGER NOT NULL, id INTEGER NOT NULL, status VARCHAR(20) NOT NULL, item_count INTEGER NOT NULL, PRIMARY KEY (shop_id, id))",
  );
  await harness.exec(
    `CREATE TABLE readings (device VARCHAR(40) NOT NULL, at ${datetimeColumn()} NOT NULL, level INTEGER, PRIMARY KEY (device, at))`,
  );
  await harness.exec(
    `CREATE TABLE statuses (id VARCHAR(20) NOT NULL PRIMARY KEY, is_final ${booleanColumn()} NOT NULL)`,
  );
}

/** Two shops' orders, the same ids in each: 1:1 open, 1:2 paid, 2:1 sent and 2:2 open. */
export async function seedOrders(harness: Harness): Promise<void> {
  await harness.reset("orders");
  for (const [shopId, id, status] of [
    [1, 1, "open"],
    [1, 2, "paid"],
    [2, 1, "sent"],
    [2, 2, "open"],
  ]) {
    await harness.exec("INSERT INTO orders (shop_id, id, status, item_count) VALUES (?, ?, ?, 0)", [
      shopId,
      id,
      status,
    ]);
  }
}

/** Each of `orders`' rows as `shop:id status`, in key order, read past the library. */
export async function orderRows(harness: Harness): Promise<string[]> {
  const rows = await harness.exec("SELECT shop_id, id, status FROM orders ORDER BY shop_id, id");
  return rows.map(
    (row) => `${Number(row["shop_id"])}:${Number(row["id"])} ${String(row["status"])}`,
  );
}

/** A record's key as `shop:id`. */
export const keyOf = ({ shopId, id }: Order) => `${shopId}:${id}`;
