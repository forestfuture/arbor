import { beforeAll, describe, expect, test } from "vite-plus/test";
import { runGenerate } from "../../../packages/arbor/cli/generate/command.ts";
import { stripsTypes } from "../../support/console.ts";
import { inPty, ptyAvailable } from "../../support/pty.ts";
import { scratchDirs } from "../../support/scratch.ts";
import { migrateSqliteProject, writeSqliteProject } from "../../support/sqlite-project.ts";

const scratch = scratchDirs();
const cli = new URL("../../../packages/arbor/cli/bin.ts", import.meta.url).pathname;

// What a terminal does on /sqlite that piped streams can't show. See docs/agents/workflow.md, step 3.
describe.skipIf(!ptyAvailable || !stripsTypes)("arbor console on /sqlite, on a terminal", () => {
  let cwd: string;
  beforeAll(async () => {
    cwd = writeSqliteProject(scratch("sqlite-console-pty-", true));
    await runGenerate({ cwd, kind: "model", name: "Product", columns: ["name:string!"] }, () => {});
    await migrateSqliteProject(cwd);
  });

  // A line that runs synchronously, as a node:sqlite query does, gets Ctrl-C as a signal (#107).
  test("in a sandbox, Ctrl-C stops a line that runs synchronously, and the session carries on", async () => {
    const run = await inPty({
      cwd,
      argv: ["node", cli, "console", "--sandbox"],
      steps: [
        { expect: "sandbox> " },
        { send: "while (true) {}\r" },
        { wait: 0.5 },
        { send: "\u0003" },
        { expect: "sandbox> " },
        { send: "6 * 7\r" },
        { expect: "42" },
        { send: "\u0004" },
        { exit: 20 },
      ],
    });

    expect(run.failed).toBeNull();
    expect(run.exitCode).toBe(0);
  }, 90_000);
});
