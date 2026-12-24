// Runs the comparison on a Hetzner Cloud server made for it, as `vp run bench:hetzner` does: creates the server, copies the checked-out commit to it, compares the ORMs several times, copies each run's files back, then deletes the server. The README says how to set it up.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { steps } from "./harness/steps.ts";

/** The hcloud context, whose token should reach a project with nothing else in it. */
const context = "arbor-bench";
/** Marks each server this makes, so the next run finds one that was left behind. */
const label = "arbor-bench";
/** 8 dedicated vCPUs. The cheaper plans share theirs with other customers, so they're too noisy. */
const serverType = "ccx33";
const timeLimitHours = 3;

const { values } = parseArgs({
  options: {
    folder: { type: "string" },
    location: { type: "string", default: "hel1" },
    rounds: { type: "string", default: "30" },
    runs: { type: "string", default: "5" },
  },
});
for (const option of ["rounds", "runs"] as const) {
  if (!/^[1-9]\d*$/.test(values[option])) {
    throw new Error(`--${option} takes a whole number of 1 or more, not ${values[option]}`);
  }
}

/** Whether deleting the server failed once, so Ctrl-C now ends the script without deleting it. */
let isRetrying = false;
const { run, stop, isStopped } = steps({
  onStop: () => {
    if (!isRetrying) console.log("\nStopping. Wait until the server is deleted.");
  },
});
const stoppable = { stoppable: true, capture: true };
/** For a command that must finish even when this is stopped, but not wait forever. */
const unstoppable = { stoppable: false, capture: true, timeLimitMs: 60 * 1000 };

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

// HCLOUD_TOKEN would win over the context, and may reach another project.
const { HCLOUD_TOKEN: _, ...env } = process.env;
const hcloud = (args: string[], options: typeof stoppable | typeof unstoppable) =>
  run("hcloud", ["--context", context, ...args], { ...options, env });

/** The names of the servers this has made that still exist, or undefined if Hetzner didn't say. */
async function servers(): Promise<string[] | undefined> {
  const args = ["server", "list", "--selector", label, "--output", "json"];
  const { succeeded, output } = await hcloud(args, unstoppable);
  if (!succeeded) return undefined;
  try {
    return (JSON.parse(output) as { name: string }[]).map((server) => server.name);
  } catch {
    return undefined; // Never thrown: the script would end before it deletes the server.
  }
}

const deleteCommand = (server: string) => `hcloud --context ${context} server delete ${server}`;

const git = (...args: string[]) =>
  run("git", ["-C", fileURLToPath(new URL("../..", import.meta.url)), ...args], stoppable);

const changes = await git("status", "--porcelain", "--untracked-files=no");
if (!changes.succeeded) fail("Couldn't read the repository's state.");
if (changes.output !== "") {
  fail("Commit your changes first: the server gets the checked-out commit, without them.");
}
const leftBehind = await servers();
if (leftBehind === undefined) {
  fail(
    `Couldn't list the servers in hcloud's context ${context}. The README says how to set it up.`,
  );
}
if (leftBehind.length > 0) {
  fail(
    `A server from an earlier run still exists, and costs money. If no other run is using it, delete it, then try again:\n${leftBehind.map(deleteCommand).join("\n")}`,
  );
}

const time = new Date().toISOString().replaceAll(":", "-").slice(0, 19);
const name = `arbor-bench-${time.toLowerCase()}`;
const folder =
  values.folder ?? fileURLToPath(new URL(`./results/hetzner-${time}`, import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "arbor-hetzner-"));
const key = join(scratch, "key");
const bundle = join(scratch, "repo.bundle");

const stoppedOr = (message: string) => new Error(isStopped() ? "Stopped." : message);

/** Runs a step that has to succeed for the next one to make sense. */
async function must(what: string, step: Promise<{ succeeded: boolean; output: string }>) {
  const { succeeded, output } = await step;
  if (!succeeded) throw stoppedOr(`Couldn't ${what}.`);
  return output;
}

// The server's own key, and nothing from the user's SSH settings. A server this new has no known
// host key, so the first one it shows is kept for the run.
const sshSettings = [
  "IdentitiesOnly=yes",
  "BatchMode=yes",
  "ConnectTimeout=10",
  "LogLevel=ERROR",
  "ServerAliveInterval=15",
  "ServerAliveCountMax=8",
  "StrictHostKeyChecking=accept-new",
  `UserKnownHostsFile=${join(scratch, "known_hosts")}`,
];
const sshOptions = ["-F", "none", "-i", key, ...sshSettings.flatMap((each) => ["-o", each])];

async function waitForSsh(host: string): Promise<void> {
  for (let attempt = 0; attempt < 60 && !isStopped(); attempt++) {
    const { succeeded } = await run("ssh", [...sshOptions, host, "true"], stoppable);
    if (succeeded) return;
    await sleep(2000);
  }
  throw stoppedOr("The server never answered over SSH.");
}

/** Whether Hetzner was asked for the server, so it may exist even if the command failed. */
let mayExist = false;

async function compareOnServer(): Promise<void> {
  const keygen = ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", key];
  await must("make an SSH key", run("ssh-keygen", keygen, stoppable));
  await must("bundle the repository", git("bundle", "create", "--quiet", bundle, "HEAD"));
  // Neither is stoppable: stopped halfway, Hetzner could still make one after it was looked for.
  const addKey = ["ssh-key", "create", "--name", name, "--public-key-from-file", `${key}.pub`];
  await must("add the SSH key", hcloud(addKey, unstoppable));
  if (isStopped()) throw new Error("Stopped.");
  console.log(`Creating ${name}. If this ends without saying it's deleted, delete it yourself:`);
  console.log(deleteCommand(name));
  const create = [
    "server",
    "create",
    "--name",
    name,
    "--type",
    serverType,
    "--image",
    "ubuntu-24.04",
    "--location",
    values.location,
    "--ssh-key",
    name,
    "--label",
    `${label}=true`,
  ];
  mayExist = true;
  await must("create the server", hcloud(create, { ...unstoppable, timeLimitMs: 5 * 60 * 1000 }));
  const ip = await must("find its address", hcloud(["server", "ip", name], stoppable));
  const host = `root@${ip.trim()}`;
  await waitForSsh(host);

  const onServer = (...args: string[]) =>
    run("ssh", [...sshOptions, host, "./hetzner.sh", ...args], { stoppable: true });
  const copy = (...paths: string[]) =>
    run("scp", ["-q", ...sshOptions, ...paths], { stoppable: true });
  const script = fileURLToPath(new URL("./hetzner.sh", import.meta.url));
  await must("copy the repository", copy(bundle, script, `${host}:`));
  await must("set the server up", onServer("setup"));
  mkdirSync(folder, { recursive: true });
  for (let number = 1; number <= Number(values.runs); number++) {
    console.log(`\nRun ${number} of ${values.runs}`);
    await must("compare the ORMs", onServer("compare", String(number), values.rounds));
    // After each run, so a later one that fails loses only itself.
    await must("copy the results back", copy(`${host}:results/run-${number}.*`, folder));
  }
}

async function isDeleted(): Promise<boolean> {
  const left = await servers();
  return left !== undefined && !left.includes(name);
}

/**
 * Deletes the server, and returns whether it's certainly gone. It tries for an hour, since the
 * network that failed a run may still be down.
 */
async function deleteServer(): Promise<boolean> {
  console.log(`\nDeleting ${name}. If this ends without saying it's deleted, delete it yourself:`);
  console.log(deleteCommand(name));
  const deadline = Date.now() + 60 * 60 * 1000;
  for (let waitMs = 2000; ; waitMs = Math.min(waitMs * 2, 30_000)) {
    if (await isDeleted()) return true;
    await hcloud(["server", "delete", name], unstoppable);
    if (await isDeleted()) return true;
    if (waitMs === 2000) {
      console.error(
        `COULDN'T DELETE ${name}, WHICH COSTS MONEY UNTIL IT'S DELETED. Trying again for an hour. To stop trying, press Ctrl-C and delete it yourself.`,
      );
      isRetrying = true;
      process.once("SIGINT", () => {
        console.error(`\nNot deleted. Delete it yourself:\n${deleteCommand(name)}`);
        process.exit(1);
      });
    }
    if (Date.now() > deadline) return false;
    await sleep(waitMs);
  }
}

// Asleep, this couldn't delete the server. macOS then stays awake until this ends, unless its lid is
// closed. Elsewhere, and if it can't start, that's left to the user.
if (process.platform === "darwin") {
  spawn("caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore" })
    .on("error", () => {})
    .unref();
}
const limit = setTimeout(
  () => {
    console.error(`Stopping: this has run for ${timeLimitHours} hours.`);
    stop("SIGTERM");
  },
  timeLimitHours * 60 * 60 * 1000,
);
try {
  await compareOnServer();
  console.log(`\nWrote ${folder}\nSee how closely the runs agree:`);
  console.log(`vp run bench:agreement ${folder}/*.json`);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
clearTimeout(limit);
try {
  rmSync(scratch, { recursive: true, force: true });
} catch (error) {
  console.error(`Couldn't remove ${scratch}: ${(error as Error).message}`);
}
if (mayExist) {
  if (await deleteServer()) {
    console.log(`Deleted ${name}.`);
  } else {
    console.error(`Gave up. Delete the server yourself:\n${deleteCommand(name)}`);
    process.exitCode = 1;
  }
}
await hcloud(["ssh-key", "delete", name], unstoppable);
