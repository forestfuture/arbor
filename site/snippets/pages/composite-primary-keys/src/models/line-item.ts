import { belongsTo } from "@forestfuture/arbor";
import { ApplicationRecord } from "./application-record";
import { Order } from "./order";

export class LineItem extends ApplicationRecord {
  order = belongsTo(Order, { foreignKey: ["shopId", "orderId"], optional: true });
}
