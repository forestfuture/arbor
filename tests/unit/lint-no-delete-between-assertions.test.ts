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
  ],
});
