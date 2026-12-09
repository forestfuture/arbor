// Joining an association through another (#452): a join for each hop, in turn.
import { beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import {
  belongsTo,
  hasMany,
  hasOne,
  IncompatibleRelation,
  Model,
  UnknownAttribute,
} from "../../packages/arbor/src/index.ts";
import { openHarness, type Harness } from "../support/harness.ts";

class Project extends Model.define({
  id: { type: "integer", null: false },
  name: { type: "string", null: false },
  archived: { type: "integer", null: false },
}) {
  static table = "projects";

  assignments = hasMany(Assignment);
  members = hasMany(User, { through: "assignments", source: "user" });
  remarks = hasMany(Remark, { as: "commentable" });
  remarkers = hasMany(User, { through: "remarks", source: "user" });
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
  liveProject = belongsTo(Project, {
    foreignKey: "projectId",
    optional: true,
    scope: (q) => q.where({ archived: 0 }),
  });
  liveTarget = belongsTo(LiveProject, { foreignKey: "projectId", optional: true });
}

/** The assignments table, through a Model whose default scope keeps only the leads. */
class LeadAssignment extends Model.define({
  id: { type: "integer", null: false },
  userId: "integer",
  projectId: "integer",
  role: "string",
}) {
  static table = "assignments";

  static {
    this.defaultScope((q) => q.where({ role: "lead" }));
  }

  project = belongsTo(Project, { optional: true });
}

/** The projects table, through a Model whose default scope keeps only the projects not archived. */
class LiveProject extends Model.define({
  id: { type: "integer", null: false },
  name: { type: "string", null: false },
  archived: { type: "integer", null: false },
}) {
  static table = "projects";

  static {
    this.defaultScope((q) => q.where({ archived: 0 }));
  }
}

class User extends Model.define({
  id: { type: "integer", null: false },
  email: { type: "string", null: false },
}) {
  static table = "users";

  assignments = hasMany(Assignment);
  projects = hasMany(Project, { through: "assignments" });
  collaborators = hasMany(User, { through: "projects", source: "members" });
  leads = hasMany(Assignment, { scope: (q) => q.where({ role: "lead" }) });
  ledProjects = hasMany(Project, { through: "leads", source: "project" });
  openProjects = hasMany(Project, {
    through: "assignments",
    source: "project",
    scope: (q) => q.where({ archived: 0 }),
  });
  liveProjects = hasMany(Project, { through: "assignments", source: "liveProject" });
  leadAssignments = hasMany(LeadAssignment, { foreignKey: "userId" });
  projectsLed = hasMany(Project, { through: "leadAssignments", source: "project" });
  unarchivedProjects = hasMany(LiveProject, { through: "assignments", source: "liveTarget" });
  projectRemarks = hasMany(Remark, { through: "projects", source: "remarks" });
}

class Photo extends Model.define({
  id: { type: "integer", null: false },
  title: "string",
}) {
  static table = "photos";
}

class Remark extends Model.define({
  id: { type: "integer", null: false },
  body: "string",
  commentableType: "string",
  commentableId: "integer",
  userId: "integer",
}) {
  static table = "remarks";

  commentable = belongsTo([Project, Photo], { optional: true });
  user = belongsTo(User, { optional: true });
}

class Profile extends Model.define({
  id: { type: "integer", null: false },
  userId: { type: "integer", null: false },
  bio: "string",
}) {
  static table = "profiles";

  user = belongsTo(User);
  firstProject = hasOne(Project, { through: "user", source: "projects" });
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
    await harness.reset(
      "assignments",
      "projects",
      "profiles",
      "remarks",
      "photos",
      "comments",
      "posts",
      "users",
    );
    await harness.exec(
      "INSERT INTO users (id, email) VALUES (1, 'a@example.com'), (2, 'b@example.com'), (3, 'c@example.com'), (4, 'd@example.com')",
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

  test("where() under its name applies to the table its hops end at", async () => {
    const users = await db()
      .model(User)
      .joins("projects")
      .where({ projects: { name: "Apollo" } })
      .toArray();

    expect(ids(users)).toEqual([1]);
  });

  test("merge() of its Model's Relation applies to the table its hops end at", async () => {
    const users = await db()
      .model(User)
      .joins("projects")
      .merge(db().model(Project).where({ archived: 0 }))
      .distinct()
      .toArray();

    expect(ids(users)).toEqual([1]);
  });

  test("a merged order sorts by the table its hops end at", async () => {
    const users = await db()
      .model(User)
      .joins("projects")
      .merge(db().model(Project).order({ name: "desc" }))
      .toArray();

    expect(ids(users)).toEqual([1, 2, 1]);
  });

  test("merge() of the Model it goes through needs that association joined itself", () => {
    const merging = () =>
      db()
        .model(User)
        .joins("projects")
        .merge(db().model(Assignment).where({ role: "lead" }));

    expect(merging).toThrow(
      new IncompatibleRelation(
        "merge() of a Assignment Relation needs a User Relation that joins Assignment once, but this one doesn't join it",
      ),
    );
  });

  describe("each hop's scope is in its ON, as reading the association finds its records", () => {
    test.each([
      ["the scope of the association it goes through", "ledProjects", [1, 2]],
      ["its own scope", "openProjects", [1, 1]],
      ["its source's scope", "liveProjects", [1, 1]],
      ["the default scope of the Model it goes through", "projectsLed", [1, 2]],
      ["the default scope of its own Model", "unarchivedProjects", [1, 1]],
    ] as const)("%s", async (_scope, name, expected) => {
      const users = await db().model(User).joins(name).order({ id: "asc" }).toArray();

      expect(ids(users)).toEqual(expected);
    });
  });

  test("leftJoins() keeps a record whose hops link it to none, left-joining every hop", async () => {
    const users = await db().model(User).leftJoins("projects").order({ id: "asc" }).toArray();

    expect(ids(users)).toEqual([1, 1, 2, 3, 4]);
  });

  test("whereMissing() finds the records its hops link to none", async () => {
    const users = await db().model(User).whereMissing("projects").order({ id: "asc" }).toArray();

    expect(ids(users)).toEqual([3, 4]);
  });

  test("whereAssociated() finds a record once for each record its hops link it to", async () => {
    const users = await db().model(User).whereAssociated("projects").order({ id: "asc" }).toArray();

    expect(ids(users)).toEqual([1, 1, 2]);
  });

  test("a hasOne through another joins each hop", async () => {
    await harness.exec(
      "INSERT INTO profiles (id, user_id, bio) VALUES (1, 1, 'Sea'), (2, 4, 'Sky')",
    );

    const profiles = await db()
      .model(Profile)
      .joins("firstProject")
      .where({ firstProject: { name: "Cygnus" } })
      .toArray();

    expect(ids(profiles)).toEqual([1]);
  });

  test("an association through one that's through another joins every hop", async () => {
    await harness.exec(
      "INSERT INTO assignments (id, user_id, project_id, role) VALUES (5, 2, 3, 'member')",
    );

    const users = await db()
      .model(User)
      .joins("collaborators")
      .where({ collaborators: { email: "a@example.com" } })
      .order({ id: "asc" })
      .toArray();

    // User 1 is their own collaborator on two projects, and user 2 is user 1's on Cygnus.
    expect(ids(users)).toEqual([1, 1, 2]);
  });

  test("an association joined under one through another joins its last table", async () => {
    const users = await db()
      .model(User)
      .joins({ projects: "assignments" })
      .where({ projects: { assignments: { role: "member" } } })
      .toArray();

    expect(ids(users)).toEqual([1]);
  });

  test("joining the association it goes through by name joins that table again", async () => {
    // The through join's assignments table comes first, so the one joined by name is aliased.
    const users = await db()
      .model(User)
      .joins("projects", "assignments")
      .where({ assignments: { role: "lead" }, projects: { name: "Apollo" } })
      .toArray();

    expect(ids(users)).toEqual([1]);
  });

  test("an association through another joined under one that isn't joins each hop", async () => {
    await harness.exec(
      "INSERT INTO profiles (id, user_id, bio) VALUES (1, 1, 'Sea'), (2, 4, 'Sky')",
    );

    const profiles = await db().model(Profile).joins({ user: "projects" }).toArray();

    expect(ids(profiles)).toEqual([1, 1]);
  });

  test("a polymorphic hasMany it goes through joins only its owner's type", async () => {
    // Photo 3's remark shares project 3's id, so a join ignoring the type would find it.
    await harness.exec(
      "INSERT INTO remarks (id, body, commentable_type, commentable_id, user_id) VALUES (1, 'Planned', 'Project', 1, 2), (2, 'Snap', 'Photo', 3, 1)",
    );

    const projects = await db().model(Project).joins("remarkers").toArray();

    expect(ids(projects)).toEqual([1]);
  });

  test("a polymorphic hasMany it ends at joins only its owner's type", async () => {
    await harness.exec(
      "INSERT INTO remarks (id, body, commentable_type, commentable_id, user_id) VALUES (1, 'Planned', 'Project', 1, 2), (2, 'Snap', 'Photo', 3, 1)",
    );

    const users = await db().model(User).joins("projectRemarks").toArray();

    expect(ids(users)).toEqual([1]);
  });

  test("where() under its name refuses an attribute its Model doesn't have", () => {
    expect(() =>
      db()
        .model(User)
        .joins("projects")
        // @ts-expect-error a Project has no email
        .where({ projects: { email: "a@example.com" } }),
    ).toThrow(UnknownAttribute);
  });
});
