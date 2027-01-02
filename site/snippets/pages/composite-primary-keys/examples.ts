import { Article } from "./src/models/article";
import { LineItem } from "./src/models/line-item";
import { Order } from "./src/models/order";
import { Tag } from "./src/models/tag";
import { Tagging } from "./src/models/tagging";

export async function finding() {
  // #region find
  const order = await Order.find([1, 42]); // shop 1's order 42
  const orders = await Order.find([
    [1, 41],
    [1, 42],
  ]); // an array, in the keys' order

  console.log(order.shopId, order.id); // 1 42
  // #endregion find
  return orders;
}

export async function findingTypes() {
  // #region find-types
  // @ts-expect-error -- two values, not a key
  await Order.find(1, 42);
  // @ts-expect-error -- half a key
  await Order.find([1]);
  // #endregion find-types
}

export async function creating() {
  // #region create
  const order = await Order.create({ shopId: 1, id: 43 });
  order.status = "paid";
  await order.save(); // UPDATE … WHERE "shop_id" = 1 AND "id" = 43
  // #endregion create
}

export async function writingByKey() {
  // #region write
  await Order.destroy([1, 42]); // loads the order, and runs its callbacks
  await Order.delete([
    [1, 43],
    [1, 44],
  ]); // one DELETE, without callbacks
  // #endregion write
}

export async function iterating() {
  // #region iterate
  // Shop 1's orders from 42 on, then every later shop's.
  for await (const order of Order.findEach({ start: [1, 42] })) {
    console.log(order.shopId, order.id);
  }
  // #endregion iterate
}

export async function linking() {
  // #region link
  const article = await Article.findByOrThrow({ title: "Getting started" });
  const news = await Tag.findByOrThrow({ name: "news" });

  await article.tags().push(news); // saves a tagging
  const tagging = await Tagging.find([article.id, news.id]);
  await article.tags().delete(news); // deletes only that tagging
  // #endregion link
  return tagging;
}

export async function linkingBySeveral() {
  // #region link-by-several
  const order = await Order.find([1, 42]);
  const item = await order.lineItems().create({ name: "Ink" });
  console.log(item.shopId, item.orderId); // 1 42

  const items = await LineItem.includes("order").toArray(); // each with its own shop's order
  // #endregion link-by-several
  return items;
}

export async function unlinking() {
  // #region unlink
  const item = await LineItem.findByOrThrow({ name: "Ink" });
  item.order.set(null);
  await item.save();
  console.log(item.shopId, item.orderId); // 1 null
  // #endregion unlink
}

export async function signing() {
  // #region sign
  const order = await Order.find([1, 42]);
  const signedId = await order.signedId();
  const found = await Order.findSigned(signedId); // shop 1's order 42, or null
  // #endregion sign
  return found;
}
