// `vp run bench:hetzner` (#942), with stand-ins for `hcloud`, `ssh`, `scp` and `git` that write down how they're called. Nothing here reaches Hetzner.
import { spawn } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, onTestFinished, test, vi } from "vite-plus/test";
import { scratchDirs } from "../support/scratch.ts";

const scratch = scratchDirs();
const script = fileURLToPath(new URL("../../tools/benchmarks/hetzner.ts", import.meta.url));

/** Starts the script with stand-ins. The code given to one runs before what it does by default. */
function hetzner({
  options = [],
  hcloud = "",
  ssh = "",
  git = "",
  leftBehind = "",
}: {
  options?: string[];
  hcloud?: string;
  ssh?: string;
  git?: string;
  leftBehind?: string;
} = {}) {
  const bin = scratch("hetzner-");
  const [log, server, folder] = [join(bin, "calls"), join(bin, "server"), join(bin, "results")];
  writeFileSync(log, "");
  if (leftBehind !== "") writeFileSync(server, leftBehind);
  // hcloud's stand-in keeps the server's name in a file while it exists.
  const programs = {
    hcloud: `[ "$1 $2" = "--context arbor-bench" ] || exit 9
[ -z "$HCLOUD_TOKEN" ] || exit 9
shift 2
[ "$1 $2" = "server list" ] || echo "hcloud $1 $2" >> "$LOG"
${hcloud}
case "$1 $2" in
  "server list") if [ -f "$SERVER" ]; then echo "[{\\"name\\":\\"$(cat "$SERVER")\\"}]"; else echo "[]"; fi ;;
  "server create") printf %s "$4" > "$SERVER" ;;
  "server ip") echo 192.0.2.1 ;;
  "server delete") rm "$SERVER" ;;
esac`,
    ssh: `while [ "$1" != root@192.0.2.1 ]; do shift; done
shift
echo "ssh $*" >> "$LOG"
${ssh}`,
    scp: `for last; do :; done
case "$last" in root@*) echo "scp to the server" ;; *) echo "scp back" ;; esac >> "$LOG"`,
    git,
  };
  for (const [name, code] of Object.entries(programs)) {
    writeFileSync(join(bin, name), `#!/bin/sh\nLOG="${log}"\nSERVER="${server}"\n${code}\n`);
    chmodSync(join(bin, name), 0o755);
  }
  const child = spawn(process.execPath, [script, "--folder", folder, "--runs", "2", ...options], {
    env: {
      ...process.env,
      HCLOUD_TOKEN: "another project's",
      PATH: [bin, dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter),
    },
  });
  onTestFinished(() => void child.kill("SIGKILL"));
  let printed = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk) => (printed += chunk));
  }
  const ended = new Promise<{ code: number | null; printed: string }>((resolve) => {
    child.once("close", (code) => resolve({ code, printed }));
  });
  const calls = () =>
    readFileSync(log, "utf8")
      .split("\n")
      .filter((call) => call !== "");
  return { child, ended, calls, serverExists: () => existsSync(server) };
}

const created = ["hcloud ssh-key create", "hcloud server create", "hcloud server ip"];
const deleted = ["hcloud server delete", "hcloud ssh-key delete"];

describe("vp run bench:hetzner", () => {
  test("creates a server, copies each run's files back, then deletes the server", async () => {
    const { ended, calls, serverExists } = hetzner({ options: ["--rounds", "3"] });

    const { code, printed } = await ended;
    expect(code, printed).toBe(0);
    expect(calls()).toEqual([
      ...created,
      "ssh true",
      "scp to the server",
      "ssh ./hetzner.sh setup",
      "ssh ./hetzner.sh compare 1 3",
      "scp back",
      "ssh ./hetzner.sh compare 2 3",
      "scp back",
      ...deleted,
    ]);
    expect(serverExists()).toBe(false);
    expect(printed).toMatch(/Deleted arbor-bench-/);
  });

  test("deletes the server and fails when a run fails, and keeps the earlier runs", async () => {
    const { ended, calls, serverExists } = hetzner({ ssh: '[ "$3" = 2 ] && exit 1; exit 0' });

    expect((await ended).code).toBe(1);
    expect(calls().filter((call) => call === "scp back")).toHaveLength(1);
    expect(serverExists()).toBe(false);
  });

  test("deletes a server Hetzner made though the command failed", async () => {
    const { ended, calls, serverExists } = hetzner({
      hcloud: '[ "$1 $2" = "server create" ] && { printf %s "$4" > "$SERVER"; exit 1; }',
    });

    expect((await ended).code).toBe(1);
    expect(calls()).toEqual(["hcloud ssh-key create", "hcloud server create", ...deleted]);
    expect(serverExists()).toBe(false);
  });

  test.for(["SIGINT", "SIGHUP", "SIGTERM"] as const)(
    "deletes the server when it's stopped by %s during a run",
    async (signal) => {
      const { child, ended, calls, serverExists } = hetzner({
        ssh: '[ "$2" = compare ] && exec sleep 10; exit 0',
      });
      await vi.waitFor(() => expect(calls()).toContain("ssh ./hetzner.sh compare 1 30"), 5000);

      child.kill(signal);

      const { code, printed } = await ended;
      expect(code).toBe(1);
      expect(printed).toContain("Stopped.");
      expect(calls().slice(-2)).toEqual(deleted);
      expect(serverExists()).toBe(false);
    },
  );

  test("waits for a server that's being created when it's stopped, then deletes it", async () => {
    const { child, ended, calls, serverExists } = hetzner({
      hcloud: '[ "$1 $2" = "server create" ] && sleep 0.5',
    });
    await vi.waitFor(() => expect(calls()).toContain("hcloud server create"), 5000);

    child.kill("SIGINT");

    expect((await ended).code).toBe(1);
    expect(calls()).toEqual(["hcloud ssh-key create", "hcloud server create", ...deleted]);
    expect(serverExists()).toBe(false);
  });

  test("tries again to delete the server", async () => {
    const { ended, serverExists } = hetzner({
      hcloud:
        '[ "$1 $2" = "server delete" ] && [ ! -f "$SERVER.tried" ] && { touch "$SERVER.tried"; exit 1; }',
    });

    expect((await ended).code).toBe(0);
    expect(serverExists()).toBe(false);
  });

  test("says how to delete a server it couldn't", { timeout: 30_000 }, async () => {
    const { ended } = hetzner({ hcloud: '[ "$1 $2" = "server delete" ] && exit 1' });

    const { code, printed } = await ended;
    expect(code).toBe(1);
    expect(printed).toMatch(
      /COULDN'T DELETE [^\n]*\nhcloud --context arbor-bench server delete arbor-bench-/,
    );
  });

  test("refuses while a server from an earlier run exists, and leaves it", async () => {
    const { ended, calls, serverExists } = hetzner({ leftBehind: "arbor-bench-old" });

    const { code, printed } = await ended;
    expect(code).toBe(1);
    expect(printed).toContain("hcloud --context arbor-bench server delete arbor-bench-old");
    expect(calls()).toEqual([]);
    expect(serverExists()).toBe(true);
  });

  test("refuses uncommitted changes, which the server wouldn't get", async () => {
    const { ended, calls } = hetzner({ git: 'echo " M package.json"' });

    const { code, printed } = await ended;
    expect(code).toBe(1);
    expect(printed).toContain("Commit your changes first");
    expect(calls()).toEqual([]);
  });

  test("points to the README when hcloud isn't set up", async () => {
    const { ended, calls } = hetzner({ hcloud: "exit 1" });

    const { code, printed } = await ended;
    expect(code).toBe(1);
    expect(printed).toContain("The README says how to set it up");
    expect(calls()).toEqual([]);
  });
});
