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
    location: { type: "string", default: "fsn1" },
    rounds: { type: "string", default: "30" },
    runs: { type: "string", default: "5" },
  },
});
for (const option of ["rounds", "runs"] as const) {
  if (!/^[1-9]\d*$/.test(values[option])) {
    throw new Error(`--${option} takes a whole number of 1 or more, not ${values[option]}`);
  }
}

const { run, stop, isStopped } = steps();

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

// HCLOUD_TOKEN would win over the context, and may reach another project.
const { HCLOUD_TOKEN: _, ...env } = process.env;
const hcloud = (args: string[], options: { stoppable: boolean; capture?: boolean }) =>
  run("hcloud", ["--context", context, ...args], { ...options, env });

/** The names of the servers this has made that still exist, or undefined if Hetzner didn't say. */
async function servers(): Promise<string[] | undefined> {
  const args = ["server", "list", "--selector", label, "--output", "json"];
  const { succeeded, output } = await hcloud(args, { stoppable: false, capture: true });
  if (!succeeded) return undefined;
  try {
    return (JSON.parse(output) as { name: string }[]).map((server) => server.name);
  } catch {
    return undefined; // Never thrown: the script would end before it deletes the server.
  }
}

const deleteCommand = (server: string) => `hcloud --context ${context} server delete ${server}`;

const git = (...args: string[]) =>
  run("git", ["-C", fileURLToPath(new URL("../..", import.meta.url)), ...args], {
    stoppable: true,
    capture: true,
  });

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

/** Runs a step that has to succeed for the next one to make sense. */
async function must(what: string, step: Promise<{ succeeded: boolean; output: string }>) {
  const { succeeded, output } = await step;
  if (!succeeded) throw new Error(isStopped() ? "Stopped." : `Couldn't ${what}.`);
  return output;
}

// The server's own key, and nothing from the user's SSH settings. A server this new has no known
// host key, so the first one it shows is kept for the run.
const sshOptions = [
  "-F",
  "none",
  "-i",
  key,
  "IdentitiesOnly=yes",
  "BatchMode=yes",
  "ConnectTimeout=10",
  "LogLevel=ERROR",
  "ServerAliveInterval=15",
  "ServerAliveCountMax=8",
  "StrictHostKeyChecking=accept-new",
  `UserKnownHostsFile=${join(scratch, "known_hosts")}`,
].flatMap((option) => (option.includes("=") ? ["-o", option] : [option]));

async function waitForSsh(host: string): Promise<void> {
  for (let attempt = 0; attempt < 60 && !isStopped(); attempt++) {
    const { succeeded } = await run("ssh", [...sshOptions, host, "true"], {
      stoppable: true,
      capture: true,
    });
    if (succeeded) return;
    await sleep(2000);
  }
  throw new Error(isStopped() ? "Stopped." : "The server never answered over SSH.");
}

async function compareOnServer(): Promise<void> {
  const quietly = { stoppable: true, capture: true };
  const keygen = ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", key];
  await must("make an SSH key", run("ssh-keygen", keygen, quietly));
  await must("bundle the repository", git("bundle", "create", "--quiet", bundle, "HEAD"));
  // Neither is stoppable: stopped halfway, Hetzner could still make one after it was looked for.
  const addKey = ["ssh-key", "create", "--name", name, "--public-key-from-file", `${key}.pub`];
  await must("add the SSH key", hcloud(addKey, { stoppable: false, capture: true }));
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
  await must("create the server", hcloud(create, { stoppable: false, capture: true }));
  const ip = await must("find its address", hcloud(["server", "ip", name], quietly));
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
  for (let each = 1; each <= Number(values.runs); each++) {
    console.log(`\nRun ${each} of ${values.runs}`);
    await must("compare the ORMs", onServer("compare", String(each), values.rounds));
    // After each run, so a later one that fails loses only itself.
    await must("copy the results back", copy(`${host}:results/run-${each}.*`, folder));
  }
}

/** Deletes the server and its key, and returns whether the server is certainly gone. */
async function cleanUp(): Promise<boolean> {
  const quietly = { stoppable: false, capture: true };
  let isGone = false;
  for (let attempt = 0; attempt < 5 && !isGone; attempt++) {
    if (attempt > 0) await sleep(2000);
    let left = await servers();
    if (left === undefined || left.includes(name)) {
      await hcloud(["server", "delete", name], quietly);
      left = await servers();
    }
    isGone = left !== undefined && !left.includes(name);
  }
  await hcloud(["ssh-key", "delete", name], quietly);
  rmSync(scratch, { recursive: true, force: true });
  return isGone;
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
if (await cleanUp()) {
  console.log(`Deleted ${name}.`);
} else {
  console.error(`COULDN'T DELETE ${name}, WHICH COSTS MONEY UNTIL YOU DO:\n${deleteCommand(name)}`);
  process.exitCode = 1;
}
