// Writing through a join Model whose two links share an attribute (#1011): a line item has one shop, for its order and its product.
import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import {
  belongsTo,
  hasMany,
  hasOne,
  Model,
  NotNullViolation,
  RecordNotSaved,
} from "../../packages/arbor/src/index.ts";
import { openHarness, type Harness } from "../support/harness.ts";
import {
  clearLinkTables,
  createLinkTables,
  LineItem,
  lineItemRows,
  Order,
  Product,
  seedLinks,
} from "../support/composite-links.ts";

// Its callback gives it another shop, once its save has started.
class MovingProduct extends Product {
  static {
    this.beforeSave((product) => {
      product.shopId = 2;
    });
  }
}

class MovingItem extends LineItem {
  override product = belongsTo(MovingProduct, {
    foreignKey: ["shopId", "productCode"],
    optional: true,
  });
}

class MovingOrder extends Order {
  override lineItems = hasMany(MovingItem, { foreignKey: ["shopId", "orderId"] });
  override products = hasMany(MovingProduct, { through: "lineItems", source: "product" });
}

// Its callback gives the join record a shop, as an app that stamps each row with its tenant does.
class StampedItem extends LineItem {
  static {
    this.beforeSave((item) => {
      item.shopId = 1;
    });
  }
}

class StampedOrder extends Order {
  override lineItems = hasMany(StampedItem, { foreignKey: ["shopId", "orderId"] });
  override firstItem = hasOne(StampedItem, { foreignKey: ["shopId", "orderId"] });
}

// Two products by one line item: the one sold, and the one given with it.
class GiftedItem extends LineItem {
  gift = belongsTo(Product, { foreignKey: ["shopId", "name"], optional: true });
}

class GiftingOrder extends Order {
  override firstItem = hasOne(GiftedItem, { foreignKey: ["shopId", "orderId"] });
  firstGift = hasOne(Product, { through: "firstItem", source: "gift" });
}

// The database numbers its records, so a new one has no number for its owner to share until it's saved.
class Writer extends Model.define({ id: "integer", email: { type: "string", null: false } }) {
  static table = "users";

  posts = hasMany(Post, { foreignKey: "userId" });
  ownProfiles = hasMany(Profile, { through: "posts", source: "writersProfile" });
  numberedProfiles = hasMany(Profile, { through: "posts", source: "numberedProfile" });
}

class Profile extends Model.define({ id: "integer", userId: { type: "integer", null: false } }) {
  static table = "profiles";

  user = belongsTo(Writer, { foreignKey: "userId" });
}

// Links a writer and a profile by one column: by the profile's writer, or by its own number.
class Post extends Model.define({
  id: "integer",
  userId: { type: "integer", null: false },
  title: { type: "string", null: false, default: () => "New" },
}) {
  static table = "posts";

  writersProfile = belongsTo(Profile, {
    foreignKey: "userId",
    primaryKey: "userId",
    optional: true,
  });
  numberedProfile = belongsTo(Profile, { foreignKey: "userId", optional: true });
}

const refusalOf = (association: string) =>
  new RecordNotSaved(
    `${association} can't link this Product: both link to LineItem.shopId, and the Product's shopId isn't the Order's shopId`,
  );
const refusal = refusalOf("Order.products");
const setRefusal = refusalOf("Order.firstProduct");

const seededItems = ["Ink 1:1", "Loose 1:none", "Nib 1:1", "Pen 2:1"];
const seededTitles = ["Ink 1", "Nib 1", "Pen 2"];

describe("writing through a join Model whose links share an attribute", () => {
  let harness: Harness;
  let connection: ReturnType<Harness["connect"]>;
  const order = (shopId: number, id: number) => connection.model(Order).find([shopId, id]);
  const newOrder = (attributes: { shopId?: number; id: number }) =>
    connection.model(Order).build(attributes);
  const product = (shopId: number, code: string) => connection.model(Product).find([shopId, code]);
  const titles = async () =>
    (await harness.exec("SELECT title FROM products ORDER BY title")).map((row) => row["title"]);
  const orderCount = async () => (await harness.exec("SELECT id FROM orders")).length;
  /** The order `shop:id`'s product codes, by its line items. */
  const codesOf = async (shopId: number, id: number) =>
    (
      await harness.exec(
        "SELECT product_code FROM line_items WHERE shop_id = ? AND order_id = ? ORDER BY product_code",
        [shopId, id],
      )
    ).map((row) => row["product_code"]);

  beforeAll(async () => {
    harness = await openHarness({ schema: "empty" });
    connection = harness.connect();
    await createLinkTables(harness);
    return () => harness.dispose();
  });

  beforeEach(async () => {
    await clearLinkTables(harness);
    await seedLinks(harness);
  });

  describe("on a saved owner", () => {
    test("push links a record with the owner's value", async () => {
      expect(await (await order(1, 2)).products().push(await product(1, "a"))).toBe(true);

      expect(await codesOf(1, 2)).toEqual(["a"]);
    });

    test("push refuses a record with another value, and links none given with it", async () => {
      const owner = await order(1, 2);

      await expect(
        owner.products().push(await product(1, "a"), await product(2, "a")),
      ).rejects.toThrow(refusal);

      expect(await lineItemRows(harness)).toEqual(seededItems);
    });

    test("a refused push leaves nothing for the owner's next save", async () => {
      const owner = await order(1, 2);
      await expect(owner.products().push(await product(2, "a"))).rejects.toThrow(refusal);

      await owner.saveOrThrow();

      expect(await lineItemRows(harness)).toEqual(seededItems);
    });

    test("create makes a record with the owner's value", async () => {
      await (await order(1, 2)).products().create({ shopId: 1, code: "c", title: "Cap 1" });

      expect(await codesOf(1, 2)).toEqual(["c"]);
    });

    test("create refuses a record given another value, writing nothing", async () => {
      const owner = await order(1, 2);

      await expect(
        owner.products().create({ shopId: 2, code: "c", title: "Cap 2" }),
      ).rejects.toThrow(refusal);

      expect(await titles()).toEqual(seededTitles);
      expect(await lineItemRows(harness)).toEqual(seededItems);
    });

    test("create leaves a record given no value to the database, which writes nothing", async () => {
      const owner = await order(1, 2);

      await expect(owner.products().create({ code: "c", title: "Cap" })).rejects.toThrow(
        NotNullViolation,
      );

      expect(await titles()).toEqual(seededTitles);
    });

    test("create refuses a record its callback gives another value, writing nothing", async () => {
      const owner = await connection.model(MovingOrder).find([1, 2]);

      await expect(owner.products().create({ shopId: 1, code: "c", title: "Cap" })).rejects.toThrow(
        RecordNotSaved,
      );

      expect(await titles()).toEqual(seededTitles);
      expect(await lineItemRows(harness)).toEqual(seededItems);
    });

    test("build refuses a record given another value", async () => {
      const owner = await order(1, 2);

      expect(() => owner.products().build({ shopId: 2, code: "c", title: "Cap" })).toThrow(refusal);
    });

    test("its save refuses a built record changed to another value, writing nothing", async () => {
      const owner = await order(1, 2);
      const built = owner.products().build({ shopId: 1, code: "c", title: "Cap" });
      built.shopId = 2;

      await expect(owner.save()).rejects.toThrow(refusal);

      expect(await titles()).toEqual(seededTitles);
      expect(await lineItemRows(harness)).toEqual(seededItems);
    });

    test("its save refuses a built record of another value when the join record's callback sets its own", async () => {
      const owner = await connection.model(StampedOrder).find([1, 2]);
      const built = owner.products().build({ code: "c", title: "Cap" });
      built.shopId = 2;

      await expect(owner.save()).rejects.toThrow(RecordNotSaved);

      expect(await titles()).toEqual(seededTitles);
      expect(await lineItemRows(harness)).toEqual(seededItems);
    });

    test("a linked join record saves again once its record has moved", async () => {
      const owner = await order(1, 2);
      const moved = await product(1, "a");
      await owner.lineItems().toArray();
      await owner.products().push(moved);
      const [item] = await owner.lineItems().toArray();
      moved.shopId = 2;
      moved.code = "moved";
      await moved.saveOrThrow();

      await item!.update({ name: "Cap" });

      expect(await lineItemRows(harness)).toContain("Cap 1:2");
    });

    test("a hasOne's set points its join record at a record with the owner's value", async () => {
      await (await order(1, 1)).firstProduct.set(await product(1, "b"));

      expect(await codesOf(1, 1)).toEqual(["b", "b"]);
    });

    test("a hasOne's set refuses a record with another value, leaving its join record", async () => {
      const owner = await order(1, 1);

      await expect(owner.firstProduct.set(await product(2, "a"))).rejects.toThrow(setRefusal);

      expect(await lineItemRows(harness)).toEqual(seededItems);
      expect((await owner.firstProduct())?.title).toBe("Ink 1");
    });

    test("a hasOne's set leaves its join record when the database refuses a record with no value", async () => {
      const owner = await order(1, 1);
      const unplaced = connection.model(Product).build({ code: "c", title: "Cap" });

      await expect(owner.firstProduct.set(unplaced)).rejects.toThrow(NotNullViolation);

      expect(await lineItemRows(harness)).toEqual(seededItems);
      expect((await owner.firstItem())?.shopId).toBe(1);
    });
  });

  describe("on a saved owner whose hasOne's set was refused", () => {
    test("its join record still saves", async () => {
      const owner = await order(1, 1);
      const unplaced = connection.model(Product).build({ code: "c", title: "Cap" });
      await expect(owner.firstProduct.set(unplaced)).rejects.toThrow(NotNullViolation);
      const item = await owner.firstItem();

      await item!.update({ name: "Quill", productCode: "b" });

      expect(await lineItemRows(harness)).toContain("Quill 1:1");
    });
  });

  describe("on a new owner", () => {
    test("its save links a pushed record with its value", async () => {
      const owner = newOrder({ shopId: 2, id: 7 });
      await owner.products().push(await product(2, "a"));

      await owner.saveOrThrow();

      expect(await codesOf(2, 7)).toEqual(["a"]);
    });

    test("push refuses a record with another value, and holds none given with it", async () => {
      const owner = newOrder({ shopId: 1, id: 7 });

      await expect(
        owner.products().push(await product(1, "a"), await product(2, "a")),
      ).rejects.toThrow(refusal);

      await owner.saveOrThrow();
      expect(await codesOf(1, 7)).toEqual([]);
    });

    test("its save links a record pushed before it had a value, if it's given the same", async () => {
      const owner = newOrder({ id: 7 });
      await owner.products().push(await product(2, "a"));
      owner.shopId = 2;

      await owner.saveOrThrow();

      expect(await codesOf(2, 7)).toEqual(["a"]);
    });

    test("its save refuses a record pushed before it had a value, if it's given another", async () => {
      const owner = newOrder({ id: 7 });
      await owner.products().push(await product(2, "a"));
      owner.shopId = 1;

      await expect(owner.save()).rejects.toThrow(refusal);

      expect(await orderCount()).toBe(4);
      expect(await lineItemRows(harness)).toEqual(seededItems);
    });

    test("its save refuses a pushed record of another value when the join record's callback sets its own", async () => {
      const owner = connection.model(StampedOrder).build({ id: 7 });
      await owner.products().push(await product(2, "a"));
      owner.shopId = 1;

      await expect(owner.save()).rejects.toThrow(RecordNotSaved);

      expect(await orderCount()).toBe(4);
    });

    test("its save checks each of two records a join record links", async () => {
      const owner = connection.model(GiftingOrder).build({ shopId: 1, id: 7 });
      const sold = connection.model(Product).build({ code: "c", title: "Cap" });
      await owner.firstProduct.set(sold);
      await owner.firstGift.set(await product(1, "b"));
      sold.shopId = 2;

      await expect(owner.save()).rejects.toThrow(RecordNotSaved);

      expect(await orderCount()).toBe(4);
    });

    test("its save leaves out a record its join record no longer points at", async () => {
      const owner = connection.model(StampedOrder).build({ shopId: 1, id: 7 });
      owner.products().build({ code: "c", title: "Cap" });
      const [item] = await owner.lineItems().toArray();
      item!.product.set(null);

      await owner.saveOrThrow();

      expect(await lineItemRows(harness)).toContain("New 1:7");
      expect(await titles()).toEqual(seededTitles);
    });

    test("a hasOne's set refuses a record with another value", async () => {
      const owner = newOrder({ shopId: 1, id: 7 });

      await expect(owner.firstProduct.set(await product(2, "a"))).rejects.toThrow(setRefusal);
    });

    test("its save refuses a hasOne's record set before it had a value, if it's given another", async () => {
      const owner = newOrder({ id: 7 });
      await owner.firstProduct.set(await product(2, "a"));
      owner.shopId = 1;

      await expect(owner.save()).rejects.toThrow(setRefusal);

      expect(await orderCount()).toBe(4);
    });
  });
});

describe("writing through a join Model whose links share a number the database gives", () => {
  let harness: Harness;
  const postOwners = async () =>
    (await harness.exec("SELECT user_id FROM posts")).map((row) => Number(row["user_id"]));

  beforeAll(async () => {
    harness = await openHarness({ schema: "fixture" });
    return () => harness.dispose();
  });

  beforeEach(async () => {
    for (const table of ["posts", "profiles", "users"]) await harness.exec(`DELETE FROM ${table}`);
  });

  test("links a new record that takes its value from the new owner", async () => {
    const connection = harness.connect();
    const writer = connection.model(Writer).build({ email: "kim@example.com" });
    const profile = connection.model(Profile).build();
    profile.user.set(writer);
    await writer.ownProfiles().push(profile);

    await writer.saveOrThrow();

    expect(await postOwners()).toEqual([writer.id]);
    expect(profile.userId).toBe(writer.id);
  });

  test("links a record that takes its value from one saved since", async () => {
    const connection = harness.connect();
    const writer = connection.model(Writer).build({ email: "kim@example.com" });
    const profile = connection.model(Profile).build();
    profile.user.set(writer);
    await writer.saveOrThrow();

    expect(await writer.ownProfiles().push(profile)).toBe(true);

    expect(await postOwners()).toEqual([writer.id]);
  });

  test("writes no join record when the two are given different numbers", async () => {
    const connection = harness.connect();
    const first = await connection.model(Writer).createOrThrow({ email: "lee@example.com" });
    const writer = connection.model(Writer).build({ email: "alex@example.com" });
    writer.numberedProfiles().build({ userId: first.id! });

    await expect(writer.save()).rejects.toThrow(RecordNotSaved);

    expect(await postOwners()).toEqual([]);
  });
});
