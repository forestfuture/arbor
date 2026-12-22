import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, onTestFinished, test, vi } from "vite-plus/test";
import { openLocalBinding } from "../../../packages/arbor/cli/adapters/d1/binding.ts";
import { runConsole } from "../../../packages/arbor/cli/console/command.ts";
import { capturedStreams, stripsTypes, terminalStreams, waitFor } from "../../support/console.ts";
import type { TestDatabase } from "../../support/d1.ts";
import { scratchDirs } from "../../support/scratch.ts";
import { chosen, remoteProject, shop as makeShop } from "../../support/shop.ts";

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

/** Each file of the project's local D1 state, by its path there, with its bytes. */
function localState(cwd: string): Record<string, string> {
  const dir = join(cwd, ".wrangler/state/v3/d1");
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((each) =>
    each.isFile(),
  );
  return Object.fromEntries(
    files.map((file) => {
      const path = join(file.parentPath, file.name);
      return [path.slice(dir.length), readFileSync(path).toString("base64")];
    }),
  );
}

/** The sandbox folders in `tmp`. */
const sandboxesIn = (tmp: string) =>
  readdirSync(tmp).filter((name) => name.startsWith("arbor-sandbox-"));

/**
 * A temp folder for the current test's console alone, since other test files open sandboxes in the
 * system's at the same time (#929).
 */
function ownTempFolder(): string {
  const tmp = scratch("sandbox-tmp-");
  vi.stubEnv("TMPDIR", tmp);
  onTestFinished(() => void vi.unstubAllEnvs());
  return tmp;
}

// `arbor console --sandbox` on D1 (#107): a copy of the local database, discarded on exit.
describe("arbor console --sandbox, on a local D1", () => {
  test("works on a copy: a change it makes is gone from the local database", async () => {
    const cwd = await shop();
    const state = localState(cwd);
    const terminal = terminalStreams();
    const tmp = ownTempFolder();

    const done = runConsole({ cwd, sandbox: true }, () => {}, terminal);
    await terminal.ready();
    const opened = sandboxesIn(tmp);
    await terminal.send('await (await User.find(1)).update({ name: "Johnny" })');
    expect(await terminal.send("(await User.find(1)).name")).toBe("#=> 'Johnny'");
    terminal.input.end();

    expect(await done).toBe(0);
    expect(localState(cwd)).toEqual(state);
    expect(await savedName(cwd)).toBe("Alice");
    expect(opened).toHaveLength(1);
    expect(sandboxesIn(tmp)).toEqual([]);
  }, 90_000);

  test("-e runs its code on the copy, then discards it", async () => {
    const cwd = await shop();
    const { input, output, error, seen } = capturedStreams();

    const code = await runConsole(
      {
        cwd,
        sandbox: true,
        eval: 'await (await User.find(1)).update({ name: "Johnny" }); (await User.find(1)).name',
      },
      () => {},
      { input, output, error },
    );

    expect([code, seen.stdout]).toEqual([0, "Johnny\n"]);
    expect(seen.stderr).toContain("Sandbox: changes are discarded on exit\n");
    expect(await savedName(cwd)).toBe("Alice");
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

// `arbor console --remote --sandbox` on D1 (#107): the remote database exported into a local copy.
describe("arbor console --remote --sandbox, on D1", () => {
  test("works on a local copy of the remote database's export, and changes neither", async () => {
    const { cwd, asked, commands } = await remoteProject(scratch);
    const terminal = terminalStreams();
    const lines: string[] = [];

    const done = runConsole(
      { cwd, remote: true, sandbox: true, yes: true },
      (line) => lines.push(line),
      terminal,
    );
    await terminal.ready();
    const importing = commands()[1]!;
    const folder = dirname(importing[importing.indexOf("--persist-to") + 1]!);
    expect(readdirSync(folder)).not.toContain("export.sql");
    expect(readdirSync(folder)).toContain("state");
    expect(await terminal.send("(await User.find(1)).name")).toBe("#=> 'Remote Alice'");
    await terminal.send('await (await User.find(1)).update({ name: "Johnny" })');
    terminal.input.end();

    expect(await done).toBe(0);
    const [exported, imported] = commands();
    expect(exported).toEqual(expect.arrayContaining(["d1", "export", "DB", "--remote"]));
    expect(imported).toEqual(expect.arrayContaining(["d1", "execute", "DB", "--local"]));
    const persistTo = imported![imported!.indexOf("--persist-to") + 1]!;
    expect(persistTo.startsWith(join(tmpdir(), "arbor-sandbox-"))).toBe(true);
    expect(asked().some((call) => (call as { remoteBindings: boolean }).remoteBindings)).toBe(
      false,
    );
    expect(await savedName(cwd)).toBe("Alice");
    expect(existsSync(folder)).toBe(false);
  }, 90_000);

  test("says which database it copied and how long the export took, never Wrangler's download URL", async () => {
    const { cwd } = await remoteProject(scratch);
    const terminal = terminalStreams();
    const lines: string[] = [];

    const done = runConsole(
      { cwd, remote: true, sandbox: true, yes: true },
      (line) => lines.push(line),
      terminal,
    );
    await terminal.ready();
    await terminal.send("1 + 1");
    terminal.input.end();
    await done;

    expect(lines).toEqual([
      "Remote database DB (shop, id local-shop)",
      expect.stringMatching(/^Exported DB in \d+(\.\d)? s$/),
      "Sandbox: changes are discarded on exit",
      "Models: User",
    ]);
    expect(terminal.transcript()).toContain("\nremote sandbox> ");
    expect(terminal.transcript()).not.toContain("presigned");
  }, 90_000);

  test("on a terminal, says the export copies it and blocks it before asking for its name", async () => {
    const { cwd, commands } = await remoteProject(scratch);
    const terminal = terminalStreams();

    const done = runConsole({ cwd, remote: true, sandbox: true }, () => {}, {
      ...terminal,
      terminal: true,
    });
    await waitFor(() => terminal.transcript().includes("Type its name to continue"));
    expect(commands()).toEqual([]);
    terminal.input.write("shop\n");
    await waitFor(() => terminal.transcript().includes("remote sandbox> "), 30);
    terminal.input.write("quit\n");

    expect(await done).toBe(0);
    expect(terminal.transcript()).toContain(
      "Remote database DB (shop, id local-shop)\n" +
        "It is copied to this computer, and only the copy changes. Exporting it blocks it until the export finishes.\n",
    );
  }, 90_000);

  test("copies the preview database when the binding has one, as --remote opens it", async () => {
    const entry = {
      binding: "DB",
      database_name: "shop",
      database_id: "local-shop",
      preview_database_id: "preview-shop",
    };
    const { cwd } = await remoteProject(scratch, entry);
    const lines: string[] = [];
    const terminal = terminalStreams();

    const done = runConsole(
      { cwd, remote: true, sandbox: true, yes: true },
      (line) => lines.push(line),
      terminal,
    );
    await terminal.ready();
    expect(await terminal.send("(await User.find(1)).name")).toBe("#=> 'Remote Alice'");
    terminal.input.end();
    await done;

    expect(lines[0]).toBe("Remote preview database DB (shop, id preview-shop)");
    expect(JSON.parse(readFileSync(join(cwd, "exported-ids.json"), "utf8"))).toEqual([
      "preview-shop",
    ]);
  }, 90_000);

  test("keeps no history on a terminal, as a remote session doesn't", async () => {
    const { cwd } = await remoteProject(scratch);
    const terminal = terminalStreams();

    const done = runConsole({ cwd, remote: true, sandbox: true, yes: true }, () => {}, {
      ...terminal,
      terminal: true,
    });
    await terminal.ready();
    await terminal.send('"jane@example.com"');
    terminal.input.end();
    await done;

    expect(existsSync(join(cwd, ".wrangler/arbor-history-remote"))).toBe(false);
    expect(existsSync(join(cwd, ".wrangler/arbor-history"))).toBe(false);
  }, 90_000);

  test("says why when Wrangler can't export it, without its download URL, and exits 1", async () => {
    const { cwd } = await remoteProject(scratch);
    writeFileSync(join(cwd, "export-fails"), "");
    const lines: string[] = [];
    const tmp = ownTempFolder();

    const code = await runConsole(
      { cwd, remote: true, sandbox: true, yes: true },
      (line) => lines.push(line),
      terminalStreams(),
    );

    expect(code).toBe(1);
    expect(lines).toEqual(["Wrangler couldn't export DB: ✘ [ERROR] Export failed: see <url>"]);
    expect(sandboxesIn(tmp)).toEqual([]);
  }, 90_000);
});

// A sandbox's folder can hold a copy of production data, so a signal mustn't leave it behind (#107).
describe
  .skipIf(process.platform === "win32" || !stripsTypes)
  .each(["SIGINT", "SIGTERM", "SIGHUP"] as const)("a sandbox console sent %s", (signal) => {
  const bin = new URL("../../../packages/arbor/cli/bin.ts", import.meta.url).pathname;

  /** The console started in `cwd` with `args`, its temp folder one of its own. */
  function started(cwd: string, args: string[]) {
    const tmp = scratch("sandbox-tmp-");
    const child = spawn(process.execPath, [bin, "console", "--no-history", ...args], {
      cwd,
      env: { ...process.env, TMPDIR: tmp },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let printed = "";
    child.stdout.on("data", (chunk: Buffer) => (printed += chunk.toString()));
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    // Even when a step fails first, so no console outlives its test.
    onTestFinished(() => void child.kill("SIGKILL"));
    const left = () => sandboxesIn(tmp);
    return { child, printed: () => printed, exited, left };
  }

  test("removes the copy of a local database", async () => {
    const cwd = await shop();
    const console = started(cwd, ["--sandbox"]);
    await waitFor(() => console.printed().includes("Models: User"), 60);
    expect(console.left()).toHaveLength(1);

    console.child.kill(signal);
    await console.exited;

    expect(console.left()).toEqual([]);
  }, 90_000);

  test("removes the export of a remote database while it is still being exported", async () => {
    const { cwd } = await remoteProject(scratch);
    writeFileSync(join(cwd, "export-hangs"), "");
    onTestFinished(() => {
      const pid = join(cwd, "export-pid");
      if (!existsSync(pid)) return;
      try {
        process.kill(Number(readFileSync(pid, "utf8")), "SIGKILL");
      } catch {
        // It has ended already.
      }
    });
    const console = started(cwd, ["--remote", "--sandbox", "--yes"]);
    await waitFor(() => existsSync(join(cwd, "export-pid")), 60);
    expect(console.left()).toHaveLength(1);

    console.child.kill(signal);
    await console.exited;

    expect(console.left()).toEqual([]);
  }, 90_000);
});
