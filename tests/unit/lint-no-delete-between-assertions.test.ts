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
