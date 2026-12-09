// Joining an association through another (#452): a join for each hop, in turn.
import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { belongsTo, hasMany, Model } from "../../packages/arbor/src/index.ts";
import { openHarness, type Harness } from "../support/harness.ts";

class Project extends Model.define({
  id: { type: "integer", null: false },
  name: { type: "string", null: false },
  archived: { type: "integer", null: false },
}) {
  static table = "projects";

  assignments = hasMany(Assignment);
}

class Assignment extends Model.define({
  id: { type: "integer", null: false },
  userId: "integer",
  projectId: "integer",
  role: "string",
}) {
  static table = "assignments";

  user = belongsTo(User, { optional: true });
  project = belongsTo(Project, { optional: true });
}

class User extends Model.define({
  id: { type: "integer", null: false },
  email: { type: "string", null: false },
}) {
  static table = "users";

  assignments = hasMany(Assignment);
  projects = hasMany(Project, { through: "assignments" });
}

describe("joining an association through another", () => {
  let harness: Harness;
  let database: ReturnType<Harness["connect"]>;
  const db = () => database;
  const ids = (records: readonly { id: number }[]) => records.map((record) => record.id);

  beforeAll(async () => {
    harness = await openHarness();
    database = harness.connect();
    return () => harness.dispose();
  });
  beforeEach(async () => {
    await harness.reset("assignments", "projects", "profiles", "comments", "posts", "users");
    await harness.exec(
      "INSERT INTO users (id, email) VALUES (1, 'a@example.com'), (2, 'b@example.com'), (3, 'c@example.com')",
    );
    await harness.exec(
      "INSERT INTO projects (id, name, archived) VALUES (1, 'Apollo', 0), (2, 'Borealis', 1), (3, 'Cygnus', 0)",
    );
    await harness.exec(
      "INSERT INTO assignments (id, user_id, project_id, role) VALUES (1, 1, 3, 'lead'), (2, 1, 1, 'member'), (3, 2, 2, 'lead'), (4, 3, NULL, 'lead')",
    );
  });

  test("finds a record once for each record its hops link it to", async () => {
    const users = await db().model(User).joins("projects").order({ id: "asc" }).toArray();

    expect(ids(users)).toEqual([1, 1, 2]);
  });
});
