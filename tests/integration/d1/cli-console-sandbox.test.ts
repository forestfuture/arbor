import { readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { describe, expect, test } from "vite-plus/test";
import { openLocalBinding } from "../../../packages/arbor/cli/adapters/d1/binding.ts";
import { runConsole } from "../../../packages/arbor/cli/console/command.ts";
import { terminalStreams } from "../../support/console.ts";
import type { TestDatabase } from "../../support/d1.ts";
import { scratchDirs } from "../../support/scratch.ts";
import { chosen, shop as makeShop } from "../../support/shop.ts";

const scratch = scratchDirs();
const shop = () => makeShop(scratch);

/** The name of the user with id 1 in the project's own local database. */
async function savedName(cwd: string): Promise<unknown> {
  const opened = await openLocalBinding(cwd, chosen(cwd));
  if (typeof opened === "string") throw new Error(opened);
  try {
    return await (opened.binding as TestDatabase)
      .prepare("SELECT name FROM users WHERE id = 1")
      .first("name");
  } finally {
    await opened.dispose();
  }
}

/** The sandbox folders the console has made in the OS temp folder and not removed. */
const sandboxes = () => readdirSync(tmpdir()).filter((name) => name.startsWith("arbor-sandbox-"));

// `arbor console --sandbox` on D1 (#107): a copy of the local database, discarded on exit.
describe("arbor console --sandbox, on a local D1", () => {
  test("works on a copy: a change it makes is gone from the local database", async () => {
    const cwd = await shop();
    const terminal = terminalStreams();

    const done = runConsole({ cwd, sandbox: true }, () => {}, terminal);
    await terminal.ready();
    const before = sandboxes();
    await terminal.send('await (await User.find(1)).update({ name: "Johnny" })');
    expect(await terminal.send("(await User.find(1)).name")).toBe("#=> 'Johnny'");
    terminal.input.end();

    expect(await done).toBe(0);
    expect(await savedName(cwd)).toBe("Alice");
    expect(before.length).toBeGreaterThan(0);
    expect(sandboxes().filter((name) => before.includes(name))).toEqual([]);
  }, 90_000);

  test("says it is a sandbox, after the database it copied", async () => {
    const cwd = await shop();
    const terminal = terminalStreams();
    const lines: string[] = [];

    const done = runConsole({ cwd, sandbox: true }, (line) => lines.push(line), terminal);
    await terminal.ready();
    terminal.input.end();
    await done;

    expect(lines).toEqual([
      "Local database DB (.wrangler/state)",
      "Sandbox: changes are discarded on exit",
      "Models: User",
    ]);
  }, 90_000);

  test("marks its prompt sandbox", async () => {
    const cwd = await shop();
    const terminal = terminalStreams();
    const done = runConsole({ cwd, sandbox: true }, () => {}, terminal);
    await terminal.ready();

    await terminal.send("1 + 1");

    expect(terminal.transcript()).toContain("\nsandbox> ");
    terminal.input.end();
    await done;
  }, 90_000);
});
