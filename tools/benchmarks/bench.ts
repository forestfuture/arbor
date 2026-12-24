// Runs the comparison from start to finish, as `vp run bench` does: starts compose.yml's postgres-bench, runs `vp run bench:compare` with the options it's given, which opens the page, then removes the server and its data.
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const service = "postgres-bench";
const compose = ["compose", "--file", fileURLToPath(new URL("../../compose.yml", import.meta.url))];

const options = process.argv.slice(2);
const compareOptions = options.includes("--no-open")
  ? options.filter((option) => option !== "--no-open")
  : [...options, "--open"];

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (process.env["BENCHMARK_DATABASE_URL"] !== undefined) {
  fail(
    `BENCHMARK_DATABASE_URL names another server, and this starts its own. Use \`vp run bench:compare\`, or unset it.`,
  );
}
if (spawnSync("docker", ["info"], { stdio: "ignore" }).status !== 0) {
  fail("Docker isn't running, or isn't installed. Start it, then try again.");
}
const running = spawnSync("docker", [...compose, "ps", "--status", "running", "--quiet", service], {
  encoding: "utf8",
});
if (running.status !== 0) fail(running.stderr);
const wasRunning = running.stdout.trim() !== "";

// Ctrl-C reaches the command that's running too, so this only has to outlive it and clean up. A
// SIGTERM reaches this process alone, so it's passed on.
let stoppedBy: NodeJS.Signals | undefined;
let stopCommand: (() => void) | undefined;
for (const signal of ["SIGINT", "SIGHUP", "SIGTERM"] as const) {
  process.on(signal, () => {
    stoppedBy ??= signal;
    if (signal === "SIGTERM") stopCommand?.();
  });
}

/** Runs a command to its end, and returns whether it succeeded. */
function run(command: string, args: string[], { detached = false } = {}): Promise<boolean> {
  const child = spawn(command, args, { stdio: "inherit", detached });
  if (!detached) stopCommand = () => child.kill("SIGTERM");
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => {
      stopCommand = undefined;
      resolve(code === 0);
    });
  });
}

let succeeded = false;
try {
  succeeded =
    (await run("docker", [...compose, "up", "--detach", "--wait", service])) &&
    stoppedBy === undefined &&
    (await run("vp", ["run", "bench:compare", ...compareOptions]));
} finally {
  if (wasRunning) {
    console.log(`Left ${service} running, as it was before.`);
  } else {
    // Detached, so a second Ctrl-C doesn't stop it.
    const remove = [...compose, "rm", "--stop", "--force", "--volumes", service];
    if (!(await run("docker", remove, { detached: true }))) succeeded = false;
  }
}
process.exitCode = succeeded && stoppedBy === undefined ? 0 : 1;
