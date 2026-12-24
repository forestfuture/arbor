// Runs the comparison from start to finish, as `vp run bench` does: starts compose.yml's postgres-bench, runs `vp run bench:compare` with the options it's given, which opens the page, then removes the server and its data.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { steps } from "./harness/steps.ts";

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

const { run, isStopped } = steps();
let { succeeded } = await run("docker", [...compose, "up", "--detach", "--wait", service], {
  stoppable: true,
});
if (succeeded) {
  const compared = await run("vp", ["run", "bench:compare", ...compareOptions], {
    stoppable: true,
  });
  succeeded = compared.succeeded;
}
if (wasRunning) {
  console.log(`Left ${service} running, as it was before.`);
} else {
  const remove = [...compose, "rm", "--stop", "--force", "--volumes", service];
  if (!(await run("docker", remove, { stoppable: false })).succeeded) succeeded = false;
}
process.exitCode = succeeded && !isStopped() ? 0 : 1;
