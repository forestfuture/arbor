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

// Each command runs in a process group of its own, so a signal is passed on to all of it: `vp run`
// doesn't pass one to the script it runs. This process outlives the command, to clean up.
let isStopped = false;
let stopCommand: ((signal: NodeJS.Signals) => void) | undefined;
for (const signal of ["SIGINT", "SIGHUP", "SIGTERM"] as const) {
  process.on(signal, () => {
    isStopped = true;
    stopCommand?.(signal);
  });
}

/** Runs a command to its end, and returns whether it succeeded. Only a stoppable one gets signals. */
function run(command: string, args: string[], { stoppable }: { stoppable: boolean }) {
  // Without the terminal's input, which a process outside the terminal's own group can't read.
  const child = spawn(command, args, { stdio: ["ignore", "inherit", "inherit"], detached: true });
  if (stoppable) {
    stopCommand = (signal) => {
      try {
        process.kill(-child.pid!, signal);
      } catch {
        // It has just ended.
      }
    };
  }
  return new Promise<boolean>((resolve) => {
    const end = (succeeded: boolean) => {
      stopCommand = undefined;
      resolve(succeeded);
    };
    child.once("error", (error) => {
      console.error(`Couldn't run ${command}: ${error.message}`);
      end(false);
    });
    child.once("close", (code) => end(code === 0));
  });
}

let succeeded =
  (await run("docker", [...compose, "up", "--detach", "--wait", service], { stoppable: true })) &&
  !isStopped &&
  (await run("vp", ["run", "bench:compare", ...compareOptions], { stoppable: true }));
if (wasRunning) {
  console.log(`Left ${service} running, as it was before.`);
} else {
  const remove = [...compose, "rm", "--stop", "--force", "--volumes", service];
  if (!(await run("docker", remove, { stoppable: false }))) succeeded = false;
}
process.exitCode = succeeded && !isStopped ? 0 : 1;
