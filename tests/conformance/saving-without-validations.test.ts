import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { Model } from "../../packages/arbor/src/index.ts";
import { openHarness, type Harness } from "../support/harness.ts";

/** The callbacks the records ran, in order. */
const ran: string[] = [];

/** A volume whose slug rule is newer than its rows, so an older one may fail it. */
class Volume extends Model.define({
  id: { type: "integer", null: false },
  title: "string",
  slug: "string",
  shelvedAt: "datetime",
  updatedAt: "datetime",
}) {
  static table = "volumes";

  static {
    this.validates("slug", { format: /^[a-z-]+$/ });
    this.beforeValidation(() => void ran.push("beforeValidation"));
    this.afterValidation(() => void ran.push("afterValidation"));
    this.beforeSave(() => void ran.push("beforeSave"));
    this.aroundSave(async (_, next) => {
      ran.push("aroundSave, before");
      await next();
      ran.push("aroundSave, after");
    });
    this.beforeUpdate(() => void ran.push("beforeUpdate"));
    this.afterUpdate(() => void ran.push("afterUpdate"));
    this.afterSave(() => void ran.push("afterSave"));
    this.afterCommit(() => void ran.push("afterCommit"));
  }
}

const SHELVED_AT = new Date("2026-12-25T09:00:00.000Z");

describe("save({ validate: false })", () => {
  let harness: Harness;

  beforeAll(async () => {
    harness = await openHarness();
    return () => harness.dispose();
  });
  beforeEach(async () => {
    await harness.reset("volumes");
    await harness.exec("INSERT INTO volumes (id, title, slug) VALUES (?, ?, ?)", [
      1,
      "Soups",
      "Old Slug",
    ]);
    ran.length = 0;
  });

  test("writes a record a rule refuses, with a new updatedAt", async () => {
    const volume = await harness.connect().model(Volume).find(1);
    volume.shelvedAt = SHELVED_AT;

    expect(await volume.save({ validate: false })).toBe(true);

    const stored = await harness.connect().model(Volume).find(1);
    expect(stored.shelvedAt).toEqual(SHELVED_AT);
    expect(stored.updatedAt).toBeInstanceOf(Date);
  });

  test("runs every callback but the validation ones", async () => {
    const volume = await harness.connect().model(Volume).find(1);
    volume.shelvedAt = SHELVED_AT;

    await volume.save({ validate: false });

    expect(ran).toEqual([
      "beforeSave",
      "aroundSave, before",
      "beforeUpdate",
      "afterUpdate",
      "aroundSave, after",
      "afterSave",
      "afterCommit",
    ]);
  });
});
