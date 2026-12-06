import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { hasMany, Model } from "../../packages/arbor/src/index.ts";
import { openHarness, type Harness } from "../support/harness.ts";

/** What each `Member` read as its validation context, and where. */
const seen: [string, unknown][] = [];

class Member extends Model.define({
  id: { type: "integer", null: false },
  email: "string",
  role: "string",
}) {
  static table = "users";
  static validationContexts = ["signup"] as const;

  static {
    this.beforeValidation((member) => {
      seen.push(["beforeValidation", member.validationContext]);
    });
    this.validates("role", {
      presence: true,
      if: (member) => {
        seen.push(["if", member.validationContext]);
        return member.validationContext === "update";
      },
    });
    this.afterValidation((member) => {
      seen.push(["afterValidation", member.validationContext]);
    });
    this.beforeSave((member) => {
      seen.push(["beforeSave", member.validationContext]);
    });
  }
}

class Chapter extends Model.define({
  id: { type: "integer", null: false },
  userId: { type: "integer", null: false },
  title: { type: "string", null: false },
}) {
  static table = "posts";

  static {
    this.afterValidation((chapter) => {
      seen.push([`chapter ${chapter.title}`, chapter.validationContext]);
    });
  }
}

class Booking extends Model.define({
  id: { type: "integer", null: false },
  userId: { type: "integer", null: false },
  title: { type: "string", null: false },
}) {
  static table = "posts";
  static validationContexts = ["signup"] as const;

  static {
    this.validates("title", {
      presence: true,
      unless: (booking) => {
        seen.push(["unless", booking.validationContext]);
        return false;
      },
    });
    this.validates("id", {
      comparison: {
        greaterThan: (booking) => {
          seen.push(["comparison", booking.validationContext]);
          return 0;
        },
      },
    });
  }
}

class Novelist extends Model.define({
  id: { type: "integer", null: false },
  email: "string",
}) {
  static table = "users";
  static validationContexts = ["publish"] as const;

  chapters = hasMany(Chapter, { foreignKey: "userId" });

  static {
    this.validatesAssociated("chapters");
  }
}

/** A Novelist without validatesAssociated: its chapters are validated only as they're autosaved. */
class Author extends Model.define({
  id: { type: "integer", null: false },
  email: "string",
}) {
  static table = "users";
  static validationContexts = ["publish"] as const;

  chapters = hasMany(Chapter, { foreignKey: "userId" });
}

/** What each `Visitor` does as its validation starts: set by each test. */
let probe: (visitor: Visitor) => void = () => undefined;

class Visitor extends Model.define({
  id: { type: "integer", null: false },
  email: "string",
}) {
  static table = "users";
  static validationContexts = ["signup"] as const;

  static {
    this.beforeValidation((visitor) => probe(visitor));
  }
}

let harness: Harness;

beforeAll(async () => {
  harness = await openHarness();
});
afterAll(() => harness?.dispose());
beforeEach(async () => {
  seen.length = 0;
  await harness.reset("posts", "users");
});

describe("validationContext", () => {
  test('reads "create" while a new record is validated', async () => {
    const member = harness.connect().model(Member).build({ email: "jane@example.com" });

    expect(await member.isValid()).toBe(true);
    expect(seen).toEqual([
      ["beforeValidation", "create"],
      ["if", "create"],
      ["afterValidation", "create"],
    ]);
  });

  test('reads "update" while a saved record is validated', async () => {
    const member = await harness.connect().model(Member).create({ email: "jane@example.com" });
    seen.length = 0;

    expect(await member.isValid()).toBe(false);
    expect(seen).toEqual([
      ["beforeValidation", "update"],
      ["if", "update"],
      ["afterValidation", "update"],
    ]);
  });
});

describe("a context given to isValid or save", () => {
  test("reads as it was given: one context", async () => {
    const member = harness.connect().model(Member).build({ email: "jane@example.com" });

    await member.isValid("signup");
    expect(seen).toContainEqual(["if", "signup"]);
  });

  test("reads as it was given: a list", async () => {
    const member = harness.connect().model(Member).build({ email: "jane@example.com" });

    await member.isValid(["create", "signup"]);
    expect(seen).toContainEqual(["if", ["create", "signup"]]);
  });

  test("save and saveOrThrow validate in it", async () => {
    const member = harness.connect().model(Member).build({ email: "jane@example.com" });

    await member.save({ context: "signup" });
    await member.saveOrThrow({ context: ["update", "signup"] });
    expect(seen.filter(([where]) => where === "afterValidation")).toEqual([
      ["afterValidation", "signup"],
      ["afterValidation", ["update", "signup"]],
    ]);
  });
});

describe("validationContext outside validation", () => {
  test("is undefined before validation, in beforeSave, and after", async () => {
    const member = harness.connect().model(Member).build({ email: "jane@example.com" });
    expect(member.validationContext).toBeUndefined();

    await member.save({ context: "signup" });
    expect(seen).toContainEqual(["beforeSave", undefined]);
    expect(member.validationContext).toBeUndefined();
  });

  test("is undefined after a validation that throws", async () => {
    class Faulty extends Model.define({ id: { type: "integer", null: false }, email: "string" }) {
      static table = "users";

      static {
        this.beforeValidation(() => {
          throw new Error("broken");
        });
      }
    }
    const faulty = harness.connect().model(Faulty).build({ email: "jane@example.com" });

    await expect(faulty.isValid()).rejects.toThrow("broken");
    expect(faulty.validationContext).toBeUndefined();
  });
});

describe("a rule's functions", () => {
  test("read it in unless and a comparison's bound", async () => {
    const booking = harness.connect().model(Booking).build({ id: 1, userId: 1, title: "Hi" });

    await booking.isValid("signup");
    expect(seen).toEqual([
      ["unless", "signup"],
      ["comparison", "signup"],
    ]);
  });
});

describe("the records validated with a record", () => {
  test("read a custom context as given when they're autosaved", async () => {
    const author = harness.connect().model(Author).build({ email: "jane@example.com" });
    author.chapters().build({ title: "One" });

    await author.save({ context: "publish" });
    expect(seen).toContainEqual(["chapter One", "publish"]);
  });

  test("read a custom context as given", async () => {
    const novelist = harness.connect().model(Novelist).build({ email: "jane@example.com" });
    novelist.chapters().build({ title: "One" });

    await novelist.isValid(["create", "publish"]);
    expect(seen).toEqual([["chapter One", ["create", "publish"]]]);
  });

  test('read their own "create" or "update" when the owner is given neither', async () => {
    await harness.exec("INSERT INTO users (id, email) VALUES (1, ?)", ["jane@example.com"]);
    await harness.exec("INSERT INTO posts (id, user_id, title) VALUES (1, 1, ?)", ["Saved"]);
    const novelist = await harness.connect().model(Novelist).find(1);
    await novelist.chapters().toArray();
    novelist.chapters().build({ title: "New" });

    await novelist.isValid("update");
    expect(seen).toEqual([
      ["chapter Saved", "update"],
      ["chapter New", "create"],
    ]);
  });
});

describe("isValidatingIn", () => {
  test("is true while the record is validated in the context, or a list holding it", async () => {
    const visitor = harness.connect().model(Visitor).build({ email: "jane@example.com" });
    const checks: boolean[] = [];
    probe = (validated) => checks.push(validated.isValidatingIn("signup"));

    probe(visitor);
    await visitor.isValid(["create", "signup"]);
    await visitor.isValid("signup");
    await visitor.isValid();
    probe(visitor);

    expect(checks).toEqual([false, true, true, false, false]);
  });

  test("given a list, is true when the record is validated in any context in it", async () => {
    const visitor = harness.connect().model(Visitor).build({ email: "jane@example.com" });
    const checks: boolean[] = [];
    probe = (validated) => checks.push(validated.isValidatingIn(["update", "signup"]));

    await visitor.isValid("signup");
    await visitor.isValid();

    expect(checks).toEqual([true, false]);
  });

  test("throws TypeError for a context the Model doesn't list", () => {
    const visitor = harness.connect().model(Visitor).build({ email: "jane@example.com" });

    expect(() => visitor.isValidatingIn("singup")).toThrow(
      new TypeError(
        'Visitor has no validation context "singup"; list it in static validationContexts',
      ),
    );
  });
});
