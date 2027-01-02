// Declaring an association that links by several attributes (#1011): what it takes, and what it refuses at first use.
import { describe, expect, test } from "vite-plus/test";
import { belongsTo, hasMany, hasOne, InvalidModel, Model } from "../../packages/arbor/src/index.ts";

class Order extends Model.define({
  shopId: { type: "integer", null: false },
  id: { type: "integer", null: false },
}) {
  static primaryKey = ["shopId", "id"] as const;
}

const itemAttributes = {
  id: "integer",
  shopId: { type: "integer", null: false },
  orderId: "integer",
} as const;

class Item extends Model.define(itemAttributes) {}

describe("an association that links by several attributes", () => {
  test("pairs them with the other side's primary key", () => {
    class Linked extends Model.define(itemAttributes) {
      order = belongsTo(Order, { foreignKey: ["shopId", "orderId"] });
    }

    expect(() => Linked.all()).not.toThrow();
  });

  test("pairs them with a primaryKey list", () => {
    class Linked extends Model.define(itemAttributes) {
      order = belongsTo(Order, { foreignKey: ["orderId", "shopId"], primaryKey: ["id", "shopId"] });
    }

    expect(() => Linked.all()).not.toThrow();
  });

  test("is refused with fewer than the key it points at has", () => {
    class Linked extends Model.define(itemAttributes) {
      order = belongsTo(Order, { foreignKey: ["orderId"] });
    }

    expect(() => Linked.all()).toThrow(InvalidModel);
  });

  test("is refused with more than the key it points at has", () => {
    class Shop extends Model.define({ id: "integer" }) {
      items = hasMany(Item, { foreignKey: ["shopId", "orderId"] });
    }

    expect(() => Shop.all()).toThrow(
      new InvalidModel(
        'Shop association "items" links 2 attributes (shopId, orderId) to 1 of Shop\'s (id); foreignKey and primaryKey pair in order, so give as many of each',
      ),
    );
  });

  test("is refused when it names an attribute twice", () => {
    class Linked extends Model.define(itemAttributes) {
      order = belongsTo(Order, { foreignKey: ["orderId", "orderId"] });
    }

    expect(() => Linked.all()).toThrow(
      new InvalidModel('Linked association "order" names orderId twice; give each attribute once'),
    );
  });

  test("is refused when it names none", () => {
    class Linked extends Model.define(itemAttributes) {
      order = belongsTo(Order, { foreignKey: [], primaryKey: [] });
    }

    expect(() => Linked.all()).toThrow(
      new InvalidModel('Linked association "order" lists no attributes; name at least one'),
    );
  });

  test("names the one that isn't an attribute", () => {
    class Linked extends Model.define(itemAttributes) {
      order = belongsTo(Order, { foreignKey: ["storeId", "orderId"] });
    }

    expect(() => Linked.all()).toThrow(
      new InvalidModel(
        'Linked association "order": Linked has no attribute "storeId" (check foreignKey)',
      ),
    );
  });

  test("names the pair that can't be compared", () => {
    class Linked extends Model.define({ ...itemAttributes, shopId: "real", orderId: "datetime" }) {
      order = belongsTo(Order, { foreignKey: ["shopId", "orderId"] });
    }

    expect(() => Linked.all()).toThrow(/links Linked\.orderId, stored as a datetime, to Order\.id/);
  });

  test("is refused on a polymorphic belongsTo", () => {
    class Linked extends Model.define({ ...itemAttributes, ownerType: "string" }) {
      owner = belongsTo([Order], { foreignKey: ["shopId", "orderId"] } as never);
    }

    expect(() => Linked.all()).toThrow(
      new InvalidModel(
        'Linked association "owner": a polymorphic association links by one attribute; name one in foreignKey and primaryKey',
      ),
    );
  });

  test("is refused on a hasMany of polymorphic records", () => {
    class Owned extends Model.define({ ...itemAttributes, ownerType: "string" }) {
      owner = belongsTo([Order], { foreignKey: "orderId", primaryKey: "id" });
    }
    class Owner extends Order {
      items = hasMany(Owned, { as: "owner", foreignKey: ["shopId", "orderId"] });
    }

    expect(() => Owner.all()).toThrow(/a polymorphic association links by one attribute/);
  });

  test("is refused with dependent: nullify when none of them can be null", () => {
    class Step extends Model.define({
      shopId: { type: "integer", null: false },
      orderId: { type: "integer", null: false },
      position: "integer",
    }) {
      static primaryKey = "position";
    }
    class Stepped extends Order {
      steps = hasMany(Step, { foreignKey: ["shopId", "orderId"], dependent: "nullify" });
    }

    expect(() => Stepped.all()).toThrow(
      new InvalidModel(
        "Stepped association \"steps\" can't be cleared: Step's shopId, orderId are each NOT NULL or part of its primary key; let one be null",
      ),
    );
  });

  test("is allowed without one that can be null when nothing clears it", () => {
    class Step extends Model.define({
      shopId: { type: "integer", null: false },
      orderId: { type: "integer", null: false },
      position: "integer",
    }) {
      static primaryKey = "position";

      order = belongsTo(Order, { foreignKey: ["shopId", "orderId"] });
    }
    class Stepped extends Order {
      steps = hasMany(Step, { foreignKey: ["shopId", "orderId"], dependent: "destroy" });
      step = hasOne(Step, { foreignKey: ["shopId", "orderId"] });
    }

    expect(() => Stepped.all()).not.toThrow();
  });

  test("names the inverse that links by other attributes", () => {
    class Linked extends Model.define(itemAttributes) {
      order = belongsTo(Ordered, { foreignKey: "orderId", primaryKey: "id" });
    }
    class Ordered extends Order {
      items = hasMany(Linked, { foreignKey: ["shopId", "orderId"], inverseOf: "order" });
    }

    expect(() => Ordered.all()).toThrow(
      /doesn't link Linked back to Ordered through the same keys/,
    );
  });
});
