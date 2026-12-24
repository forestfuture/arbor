// `vp run bench` (#964), with stand-ins for `docker` and `vp` that write down how they're called.
import { spawn } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test, vi } from "vite-plus/test";
import { scratchDirs } from "../support/scratch.ts";

const scratch = scratchDirs();
const script = fileURLToPath(new URL("../../tools/benchmarks/bench.ts", import.meta.url));

const start = "docker up --detach --wait postgres-bench";
const compare = "vp run bench:compare";
const remove = "docker rm --stop --force --volumes postgres-bench";

/** Starts the script with stand-ins whose shell code is given, each doing nothing by default. */
function bench({
  options = [],
  docker = "",
  vp = "",
  env = {},
}: { options?: string[]; docker?: string; vp?: string; env?: NodeJS.ProcessEnv } = {}) {
  const bin = scratch("bench-");
  const log = join(bin, "calls");
  writeFileSync(log, "");
  // The compose file's path is left out of what's written down.
  const programs = {
    docker: `LOG="${log}"\n[ "$1" = compose ] && shift 3\necho "docker $*" >> "${log}"\n${docker}`,
    vp: `LOG="${log}"\necho "vp $*" >> "${log}"\n${vp}`,
  };
  for (const [name, code] of Object.entries(programs)) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${code}\n`);
    chmodSync(join(bin, name), 0o755);
  }
  const { BENCHMARK_DATABASE_URL: _, ...inherited } = process.env;
  const child = spawn(process.execPath, [script, ...options], {
    env: {
      ...inherited,
      PATH: [bin, dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter),
      ...env,
    },
  });
  let errors = "";
  child.stderr.on("data", (chunk) => (errors += chunk));
  const ended = new Promise<{ code: number | null; errors: string }>((resolve) => {
    child.once("close", (code) => resolve({ code, errors }));
  });
  /** The commands that change something, in order. */
  const calls = () =>
    readFileSync(log, "utf8")
      .split("\n")
      .filter((call) => call !== "" && !/^docker (?:info|ps)/.test(call));
  return { child, ended, calls };
}

describe("vp run bench", () => {
  test("starts the server, compares and opens the page, then removes the server", async () => {
    const { ended, calls } = bench();

    expect((await ended).code).toBe(0);
    expect(calls()).toEqual([start, `${compare} --open`, remove]);
  });

  test("passes its options on, and doesn't open the page with --no-open", async () => {
    const { ended, calls } = bench({ options: ["--no-open", "--rounds", "1"] });

    expect((await ended).code).toBe(0);
    expect(calls()).toEqual([start, `${compare} --rounds 1`, remove]);
  });

  test("leaves a server that was already running", async () => {
    const { ended, calls } = bench({ docker: '[ "$1" = ps ] && echo 0123abcd; exit 0' });

    expect((await ended).code).toBe(0);
    expect(calls()).toEqual([start, `${compare} --open`]);
  });

  test("removes the server and fails when the comparison fails", async () => {
    const { ended, calls } = bench({ vp: "exit 3" });

    expect((await ended).code).toBe(1);
    expect(calls()).toEqual([start, `${compare} --open`, remove]);
  });

  test("removes the server without comparing when it doesn't start", async () => {
    const { ended, calls } = bench({ docker: '[ "$1" = up ] && exit 1; exit 0' });

    expect((await ended).code).toBe(1);
    expect(calls()).toEqual([start, remove]);
  });

  // The stand-in's comparison is a child of `vp`, as the real one is. It writes down when it can be
  // stopped and when it was, and ends by itself after 10 seconds or so if it never is.
  const comparing = `sh -c 'trap "echo stopped >> $0; exit" INT HUP TERM; echo comparing >> "$0"; for i in $(seq 200); do sleep 0.05; done' "$LOG"`;

  test.for(["SIGINT", "SIGHUP", "SIGTERM"] as const)(
    "stops the comparison and removes the server on %s",
    async (signal) => {
      const { child, ended, calls } = bench({ vp: comparing });
      await vi.waitFor(() => expect(calls()).toContain("comparing"), 5000);

      child.kill(signal);

      expect((await ended).code).toBe(1);
      await vi.waitFor(() => expect(calls()).toContain("stopped"), 5000);
      expect(calls().filter((call) => call !== "stopped")).toEqual([
        start,
        `${compare} --open`,
        "comparing",
        remove,
      ]);
    },
  );

  test("finishes removing the server when it's stopped again meanwhile", async () => {
    const { child, ended, calls } = bench({
      docker: '[ "$1" = rm ] && sleep 0.5 && echo removed >> "$LOG"; exit 0',
      vp: comparing,
    });
    await vi.waitFor(() => expect(calls()).toContain("comparing"), 5000);
    child.kill("SIGINT");
    await vi.waitFor(() => expect(calls()).toContain(remove), 5000);

    child.kill("SIGINT");

    expect((await ended).code).toBe(1);
    expect(calls().at(-1)).toBe("removed");
  });

  test("says when Docker isn't running, and starts nothing", async () => {
    const { ended, calls } = bench({ docker: "exit 1" });

    expect(await ended).toEqual({
      code: 1,
      errors: "Docker isn't running, or isn't installed. Start it, then try again.\n",
    });
    expect(calls()).toEqual([]);
  });

  test("refuses another server, which bench:compare is for", async () => {
    const { ended, calls } = bench({ env: { BENCHMARK_DATABASE_URL: "postgres://elsewhere/db" } });

    const { code, errors } = await ended;
    expect(code).toBe(1);
    expect(errors).toContain("vp run bench:compare");
    expect(calls()).toEqual([]);
  });
});
