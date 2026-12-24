// `vp run bench:hetzner` (#942), with stand-ins for `hcloud`, `ssh`, `scp` and `git` that write down how they're called. Nothing here reaches Hetzner.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test, vi } from "vite-plus/test";
import { scratchDirs } from "../support/scratch.ts";
import { startWithStandIns } from "./stand-ins.ts";

const scratch = scratchDirs();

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
  const folder = scratch("hetzner-");
  const server = join(folder, "server");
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
  const started = startWithStandIns({
    script: "hetzner.ts",
    options: ["--folder", join(folder, "results"), "--runs", "2", ...options],
    folder,
    programs,
    env: { ...process.env, HCLOUD_TOKEN: "another project's", SERVER: server },
  });
  return { ...started, server };
}

const created = ["hcloud ssh-key create", "hcloud server create", "hcloud server ip"];
const deleted = ["hcloud server delete", "hcloud ssh-key delete"];

describe("vp run bench:hetzner", () => {
  test("creates a server, copies each run's files back, then deletes the server", async () => {
    const { ended, calls, server } = hetzner({ options: ["--rounds", "3"] });

    const { code, output, errors } = await ended;
    expect(code, errors).toBe(0);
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
    expect(existsSync(server)).toBe(false);
    expect(output).toMatch(/Deleted arbor-bench-/);
  });

  test("deletes the server and fails when a run fails, and keeps the earlier runs", async () => {
    const { ended, calls, server } = hetzner({ ssh: '[ "$3" = 2 ] && exit 1; exit 0' });

    expect((await ended).code).toBe(1);
    expect(calls().filter((call) => call === "scp back")).toHaveLength(1);
    expect(existsSync(server)).toBe(false);
  });

  test("deletes a server Hetzner made though the command failed", async () => {
    const { ended, calls, server } = hetzner({
      hcloud: '[ "$1 $2" = "server create" ] && { printf %s "$4" > "$SERVER"; exit 1; }',
    });

    expect((await ended).code).toBe(1);
    expect(calls()).toEqual(["hcloud ssh-key create", "hcloud server create", ...deleted]);
    expect(existsSync(server)).toBe(false);
  });

  test.for(["SIGINT", "SIGHUP", "SIGQUIT", "SIGTERM"] as const)(
    "deletes the server when it's stopped by %s during a run",
    async (signal) => {
      const { child, ended, calls, server } = hetzner({
        // Longer than the test may take, so it fails unless the signal reaches this.
        ssh: '[ "$2" = compare ] && exec sleep 60; exit 0',
      });
      await vi.waitFor(() => expect(calls()).toContain("ssh ./hetzner.sh compare 1 30"), 5000);

      child.kill(signal);

      const { code, errors } = await ended;
      expect(code).toBe(1);
      expect(errors).toContain("Stopped.");
      expect(calls().slice(-2)).toEqual(deleted);
      expect(existsSync(server)).toBe(false);
    },
  );

  test("waits for a server that's being created when it's stopped, then deletes it", async () => {
    const { child, ended, calls, output, server } = hetzner({
      hcloud:
        '[ "$1 $2" = "server create" ] && for i in $(seq 200); do [ -f "$SERVER.go" ] && break; sleep 0.05; done',
    });
    await vi.waitFor(() => expect(calls()).toContain("hcloud server create"), 5000);

    child.kill("SIGINT");
    await vi.waitFor(() => expect(output()).toContain("Stopping."), 5000);
    writeFileSync(`${server}.go`, "");

    expect((await ended).code).toBe(1);
    expect(calls()).toEqual(["hcloud ssh-key create", "hcloud server create", ...deleted]);
    expect(existsSync(server)).toBe(false);
  });

  test("doesn't look for a server it never asked for", async () => {
    const { ended, calls, output } = hetzner({
      hcloud: '[ "$1 $2" = "ssh-key create" ] && exit 1',
    });

    expect((await ended).code).toBe(1);
    expect(calls()).toEqual(["hcloud ssh-key create", "hcloud ssh-key delete"]);
    expect(output()).not.toContain("Deleted");
  });

  test("says how to delete a server it can't, and keeps trying", async () => {
    const { ended, errors, output, server } = hetzner({
      hcloud: '[ "$1 $2" = "server delete" ] && [ ! -f "$SERVER.online" ] && exit 1',
    });
    await vi.waitFor(() => expect(errors()).toContain("COULDN'T DELETE arbor-bench-"), 10_000);
    expect(output()).toMatch(
      /Deleting [^\n]*\nhcloud --context arbor-bench server delete arbor-bench-/,
    );

    writeFileSync(`${server}.online`, "");

    expect((await ended).code).toBe(0);
    expect(output()).toMatch(/Deleted arbor-bench-/);
    expect(existsSync(server)).toBe(false);
  });

  test("stops trying to delete the server on Ctrl-C", async () => {
    const { child, ended, errors, output } = hetzner({
      hcloud: '[ "$1 $2" = "server delete" ] && exit 1',
    });
    await vi.waitFor(() => expect(errors()).toContain("To stop trying"), 10_000);

    child.kill("SIGINT");

    expect((await ended).code).toBe(1);
    expect(errors()).toMatch(
      /Not deleted[^\n]*\nhcloud --context arbor-bench server delete arbor-bench-/,
    );
    expect(output()).not.toContain("Stopping.");
  });

  test("refuses while a server from an earlier run exists, and leaves it", async () => {
    const { ended, calls, server } = hetzner({ leftBehind: "arbor-bench-old" });

    const { code, errors } = await ended;
    expect(code).toBe(1);
    expect(errors).toContain("hcloud --context arbor-bench server delete arbor-bench-old");
    expect(calls()).toEqual([]);
    expect(existsSync(server)).toBe(true);
  });

  test("refuses uncommitted changes, which the server wouldn't get", async () => {
    const { ended, calls } = hetzner({ git: 'echo " M package.json"' });

    const { code, errors } = await ended;
    expect(code).toBe(1);
    expect(errors).toContain("Commit your changes first");
    expect(calls()).toEqual([]);
  });

  test("points to the README when hcloud isn't set up", async () => {
    const { ended, calls } = hetzner({ hcloud: "exit 1" });

    const { code, errors } = await ended;
    expect(code).toBe(1);
    expect(errors).toContain("The README says how to set it up");
    expect(calls()).toEqual([]);
  });
});
