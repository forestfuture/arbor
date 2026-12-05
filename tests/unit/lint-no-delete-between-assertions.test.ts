import noDeleteBetweenAssertions from "../../scripts/lint/no-delete-between-assertions.mjs";
import { ruleTester } from "../support/rule-tester.ts";

// A delete between a test's assertions makes it two tests (CODING_STANDARDS.md, Tests; #756).
ruleTester.run("no-delete-between-assertions", noDeleteBetweenAssertions, {
  valid: [
    // Deleting rows before the first assertion is setup.
    `test("counts what's left", async () => {
      await db.model(User).where({ role: "guest" }).deleteAll();
      expect(await db.model(User).count()).toBe(2);
    });`,
    // A delete given to expect is what that assertion checks, such as a refusal.
    `test("every write rejects", async () => {
      await expect(shelf.save()).rejects.toThrow(ReadonlyRecord);
      await expect(shelf.destroyOrThrow()).rejects.toThrow(ReadonlyRecord);
      expect(await shelf.destroy()).toBe(false);
      expect(await shelf.reload()).toBe(shelf);
      expect(events).toEqual([]);
    });`,
    // A delete in a matcher's argument is part of its assertion too.
    `test("destroys the record", async () => {
      expect(user.isPersisted()).toBe(true);
      expect(user).toBe(await user.destroy());
      expect(user.isDestroyed()).toBe(true);
    });`,
    // A string that only names a DELETE, such as a statement's kind, deletes nothing.
    `test("deletes once", async () => {
      expect(await db.model(User).count()).toBe(1);
      const kinds = ["DELETE"];
      log("deleted");
      log("delete me");
      expect(statementKinds(events)).toEqual(kinds);
    });`,
    // A delete after the last assertion, as cleanup, is followed by none.
    `test("reads the row", async () => {
      expect(await db.model(User).count()).toBe(1);
      await db.model(User).deleteAll();
    });`,
  ],
  invalid: [
    {
      name: "a destroy between two assertions",
      code: `test("counts replies", async () => {
        const reply = await db.model(Reply).create({ topicId: 1 });
        expect(await tally(1)).toBe(1);
        await reply.destroy();
        expect(await tally(1)).toBe(0);
      });`,
      errors: [{ messageId: "deleteBetween" }],
    },
    {
      name: "a raw DELETE, in a string, a template and a tagged template, MySQL forms too",
      code: `test("touches the owner", async () => {
        expect(await updatedAt(1)).toBeDefined();
        await harness.exec("DELETE FROM comments WHERE id = ?", [1]);
        await one.prepare(\`
          delete from posts where id = \${2}\`).run();
        await harness.exec(sql\`DELETE FROM users WHERE id = \${3}\`);
        await harness.exec("DELETE IGNORE FROM users");
        await harness.exec("DELETE posts, comments FROM posts JOIN comments ON true");
        expect(await updatedAt(1)).toBeDefined();
      });`,
      errors: [
        { messageId: "deleteBetween" },
        { messageId: "deleteBetween" },
        { messageId: "deleteBetween" },
        { messageId: "deleteBetween" },
        { messageId: "deleteBetween" },
      ],
    },
    {
      name: "another API's deleteMany, under it()",
      code: `it("maps the models", async () => {
        expect(await adapter.findMany({ model: "user" })).toHaveLength(2);
        await adapter.deleteMany({ model: "user", where: [] });
        expect(await adapter.count({ model: "user" })).toBe(0);
      });`,
      errors: [{ messageId: "deleteBetween" }],
    },
    {
      name: "a batch's deleteAll, in its callback",
      code: `test("sends one batch", async () => {
        expect(await db.model(User).count()).toBe(4);
        await db.batch((b) => [b.deleteAll(db.model(User).none())]);
        expect(statementKinds(events)).toEqual(["DELETE"]);
      });`,
      errors: [{ messageId: "deleteBetween" }],
    },
    {
      name: "a delete between expect.soft assertions, under test.each",
      code: `test.each([1, 2])("counts %i", async (id) => {
        expect.soft(await tally(id)).toBe(1);
        await db.model(Reply).where({ topicId: id }).deleteAll();
        expect.soft(await tally(id)).toBe(0);
      });`,
      errors: [{ messageId: "deleteBetween" }],
    },
    {
      name: "a delete between two refusals",
      code: `test("refuses", async () => {
        await expect(user.save()).rejects.toThrow(RecordNotSaved);
        await user.destroyOrThrow();
        await expect(user.reload()).rejects.toThrow(RecordNotFound);
      });`,
      errors: [{ messageId: "deleteBetween" }],
    },
    {
      name: "a delete through a parameter named it",
      code: `test("destroys each", async () => {
        expect(await db.model(Reply).count()).toBe(2);
        await Promise.all(replies.map((it) => it.destroy()));
        await Promise.all(replies.map((it) => it.destroy().then(() => log(it.id))));
        expect(await db.model(Reply).count()).toBe(0);
      });`,
      errors: [{ messageId: "deleteBetween" }, { messageId: "deleteBetween" }],
    },
  ],
});
