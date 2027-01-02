import { hasMany } from "@forestfuture/arbor";
import { ApplicationRecord } from "./application-record";
import { LineItem } from "./line-item";

// Its key is shopId and id, so each shop numbers its own orders.
export class Order extends ApplicationRecord {
  lineItems = hasMany(LineItem, { foreignKey: ["shopId", "orderId"] });
}
