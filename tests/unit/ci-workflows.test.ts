import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { parse } from "yaml";

const github = new URL("../../.github/", import.meta.url).pathname;
const root = new URL("../../", import.meta.url).pathname;

interface Service {
  image: string;
  command: string | string[];
  tmpfs: string;
}

/** A YAML file, parsed, with the settings it merges in (`<<:`) in place. */
const readYaml = <T>(file: string): T => parse(readFileSync(file, "utf8"), { merge: true }) as T;

/** compose.yml's database servers, by name. */
const composeServices = new Map(
  Object.entries(
    readYaml<{ services: Record<string, Service> }>(join(root, "compose.yml")).services,
  ),
);

interface Step {
  uses?: string;
  run?: string;
  if?: string;
}

/** ci.yml's jobs, parsed, by name. */
const parsedCiJobs = new Map(
  Object.entries(
    readYaml<{ jobs: Record<string, { services?: unknown; steps: Step[] }> }>(
      join(github, "workflows/ci.yml"),
    ).jobs,
  ),
);

/** The workflows (`.github/workflows/`) and composite actions (`.github/actions/`). */
function workflowAndActionFiles(): string[] {
  return readdirSync(github, { recursive: true, encoding: "utf8" })
    .filter((path) => /^(?:workflows|actions)\/.*\.ya?ml$/.test(path))
    .map((path) => join(github, path));
}

const workflows = () =>
  workflowAndActionFiles().filter((file) => file.startsWith(join(github, "workflows")));

/** `uses:` references to other repositories' actions (a local `./` action is ours). */
function thirdPartyActions(file: string): string[] {
  return [...readFileSync(file, "utf8").matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm)]
    .map(([, reference]) => reference!)
    .filter((reference) => !reference.startsWith("./"));
}

// A tag can be moved to other code; a commit SHA can't (#80). Dependabot keeps the pins current.
describe("CI's third-party actions", () => {
  test("are pinned to a full commit SHA", () => {
    const unpinned = workflowAndActionFiles().flatMap((file) =>
      thirdPartyActions(file)
        .filter((reference) => !/@[0-9a-f]{40}$/.test(reference))
        .map((reference) => `${file.slice(github.length)}: ${reference}`),
    );

    expect(unpinned).toEqual([]);
  });

  test("are found, so the pin check isn't passing on nothing", () => {
    expect(workflowAndActionFiles().flatMap(thirdPartyActions).length).toBeGreaterThan(0);
  });
});

/** A workflow's own settings (before `jobs:`), and each job as its name and text. */
function partsOf(file: string): { settings: string; jobs: [string, string][] } {
  const text = readFileSync(file, "utf8");
  const start = text.indexOf("\njobs:\n");
  const jobs = text
    .slice(start)
    .split(/^(?=  [\w-]+:\s*$)/m)
    .slice(1)
    .map((job): [string, string] => [job.trim().split(":")[0]!, job]);
  return { settings: text.slice(0, start), jobs };
}

/** ci.yml's jobs, by name, each as its text. */
const ciJobs = new Map(partsOf(join(github, "workflows/ci.yml")).jobs);

/** Any write permission: one scope (`contents: write`), or all of them (`write-all`). */
const writes = /^\s*(?:permissions:\s*write-all|[\w-]+:\s*write)\b/m;

describe("CI's permissions", () => {
  test("are read-only for a whole workflow; a job that needs to write says so itself", () => {
    const widened = workflows().filter((file) => {
      const { settings } = partsOf(file);
      return !/^permissions:\n {2}contents: read$(?!\n )/m.test(settings) || writes.test(settings);
    });

    expect(widened.map((file) => file.slice(github.length))).toEqual([]);
  });
});

// A release job decides, builds, versions or publishes what users install, so it runs no dependency's
// install scripts and doesn't restore the shared cache (#80), with or without a write token.
describe("CI's release jobs, and every job that can write", () => {
  const jobs = () => workflows().flatMap((file) => partsOf(file).jobs);

  test("are the release jobs, and Scorecard's", () => {
    const writing = jobs().filter(([, job]) => writes.test(job));

    expect(writing.length).toBeGreaterThan(0);
    expect(writing.every(([name]) => name.startsWith("release-") || name === "scorecard")).toBe(
      true,
    );
  });

  // Scorecard publishes its result with `id-token: write` (#111), so its job runs nothing of ours:
  // only pinned third-party actions, with no `run:` step and no local action.
  test("Scorecard's job runs only third-party actions", () => {
    const scorecard = jobs().filter(([name]) => name === "scorecard");

    expect(scorecard).toHaveLength(1);
    const [, job] = scorecard[0]!;
    expect(job).not.toMatch(/^\s*(?:-\s*)?run:/m);
    expect(job).not.toMatch(/uses:\s*\.\//);
  });

  test("install dependencies without their install scripts or the shared cache", () => {
    const release = jobs().filter(
      ([name, job]) => name.startsWith("release-") && /setup-vp/.test(job),
    );

    expect(release.map(([name]) => name)).toEqual([
      "release-mode",
      "release-version",
      "release-pack",
      "release-publish",
    ]);
    for (const [name, job] of release) {
      expect(job, name).toMatch(
        /uses: \.\/\.github\/actions\/setup-vp\n\s+with:\n\s+release: true/,
      );
    }
  });
});

describe("CI's tests (#365)", () => {
  /** The test job's upload of a shard's results, to the end of the job. */
  const uploadStep = () => {
    const job = ciJobs.get("test") ?? "";
    return job.slice(job.indexOf("actions/upload-artifact"));
  };

  test("run in 4 shards, each with Postgres and MySQL, saving its results without the coverage floor", () => {
    const job = ciJobs.get("test") ?? "";

    expect(job).toMatch(/shard: \[1, 2, 3, 4\]/);
    expect(job).toContain("- run: scripts/databases.sh start postgres mysql\n");
    expect(job).toContain(
      "--shard=${{ matrix.shard }}/4 --coverage --coverage.thresholds.branches=0 --reporter=blob",
    );
  });

  test("name each failing test in a shard's log, beside its saved results (#402)", () => {
    const job = ciJobs.get("test") ?? "";

    expect(job).toMatch(/--reporter=blob --outputFile\.blob=.+\.json --reporter=github-actions/);
  });

  test("save a shard's results even when its tests fail (#402)", () => {
    const upload = uploadStep();

    expect(upload).toContain("if: ${{ !cancelled() }}");
  });

  // Otherwise check can merge the failed attempt's results (#410).
  test("replace a failed attempt's results when a shard is rerun (#410)", () => {
    const upload = uploadStep();

    expect(upload).toMatch(/^\s+overwrite: true$/m);
  });

  test("are merged by check before its gate fails it for a failed job (#402)", () => {
    const job = ciJobs.get("check") ?? "";
    const merge = job.indexOf("vp test --merge-reports");
    const gate = job.indexOf("needs.test.result");

    expect(merge).toBeGreaterThan(-1);
    expect(gate).toBeGreaterThan(merge);
  });

  test("leave check's gate to run after a failed merge (#402)", () => {
    const job = ciJobs.get("check") ?? "";
    const gate = job.slice(job.indexOf("- name: Every job it needs passed"));

    expect(gate).toMatch(/^- name: Every job it needs passed\n\s+if: \$\{\{ !cancelled\(\) \}\}/);
  });

  test("are merged by check, the required job, which holds the coverage floor", () => {
    const job = ciJobs.get("check") ?? "";

    expect(job).toMatch(/needs: \[lint, static, test, sqlite, d1-node-floor, mysql, mariadb\]/);
    // A skipped required check counts as passing, so check runs and fails when a job it needs did.
    expect(job).toMatch(
      /needs: \[lint, static, test, sqlite, d1-node-floor, mysql, mariadb\]\n(?:\s+#.*\n)*\s+if: \$\{\{ !cancelled\(\) \}\}/,
    );
    // The gate reads each job's result, and tests that it passed.
    for (const [name, variable] of [
      ["lint", "LINT"],
      ["static", "STATIC"],
      ["test", "TEST"],
      ["sqlite", "SQLITE"],
      ["d1-node-floor", "D1_NODE_FLOOR"],
      ["mysql", "MYSQL"],
      ["mariadb", "MARIADB"],
    ]) {
      expect(job, name).toContain(`${variable}: \${{ needs.${name}.result }}`);
      expect(job, name).toContain(`[ "$${variable}" != success ]`);
    }
    expect(job).toContain("vp test --merge-reports");
    expect(job).toContain("--coverage");
  });

  test("leave the static checks to two jobs of their own, beside them and each other", () => {
    const lintJob = ciJobs.get("lint") ?? "";
    const staticJob = ciJobs.get("static") ?? "";

    expect(lintJob).toContain("vp check");
    expect(staticJob).not.toContain("vp check");
    expect(staticJob).toContain("vp run docs:build");
    expect(lintJob).not.toContain("needs:");
    expect(staticJob).not.toContain("needs:");
  });
});

// The /sqlite entry's floor and the newest LTS, beside the .node-version the shards run (#695).
describe("CI's SQLite job", () => {
  const job = () => ciJobs.get("sqlite") ?? "";

  test("runs on Node 24.16.0, the /sqlite floor, and on Node 26, each on its own", () => {
    expect(job()).toMatch(/fail-fast: false/);
    expect(job()).toMatch(/node: \["24\.16\.0", "26"\]/);
  });

  test("runs Vite+ and the tests on the matrix's Node, and checks it does", () => {
    expect(job()).toMatch(
      /uses: \.\/\.github\/actions\/setup-vp\n\s+with:\n\s+node-version: \$\{\{ matrix\.node \}\}/,
    );
    expect(job()).toMatch(/VP_NODE_VERSION: \$\{\{ matrix\.node \}\}/);
    expect(job()).toContain("vp exec node --version");
  });

  test("runs the SQLite projects, and only them", () => {
    const runs = [...job().matchAll(/^\s+- run: (vp test.*)$/gm)].map(([, run]) => run);

    expect(runs).toEqual([
      "vp test --project conformance:sqlite --project conformance:better-sqlite3 --project integration:sqlite --project better-auth:sqlite --project better-auth:better-sqlite3",
    ]);
  });
});

// The oldest Node the arbor command runs on D1, beside the .node-version the test job's shards run (#719).
describe("CI's D1 Node floor job", () => {
  const job = () => ciJobs.get("d1-node-floor") ?? "";

  test("runs Vite+ and the tests on Node 22.19.0, and checks it does (#888)", () => {
    expect(job()).toMatch(
      /uses: \.\/\.github\/actions\/setup-vp\n\s+with:\n\s+node-version: "22\.19\.0"/,
    );
    expect(job()).toMatch(/VP_NODE_VERSION: "22\.19\.0"/);
    expect(job()).toContain("vp exec node --version");
  });

  test("runs the D1 projects, and only them, in two shards (#806)", () => {
    const runs = [...job().matchAll(/^\s+- run: (vp test.*)$/gm)].map(([, run]) => run);

    expect(runs).toEqual([
      "vp test --shard=${{ matrix.shard }}/2 --project conformance:d1 --project integration:d1 --project better-auth:d1",
    ]);
    expect(job()).toMatch(/matrix:\n\s+shard: \[1, 2\]\n/);
  });
});

// The oldest MySQL the /mysql adapter supports, beside the newest the shards run (#697).
describe("CI's MySQL databases", () => {
  test("the shards run against compose.yml's mysql (9.7), and the mysql job against its mysql-8.4", () => {
    expect(ciJobs.get("test")).toContain("- run: scripts/databases.sh start postgres mysql\n");
    expect(ciJobs.get("mysql")).toContain("- run: scripts/databases.sh start mysql-8.4\n");
    for (const name of ["test", "mysql", "check"]) {
      expect(ciJobs.get(name), name).toContain("MYSQL_URL: mysql://root@127.0.0.1:3306/arbor_test");
    }
  });

  test("the mysql job runs the MySQL projects, and only them", () => {
    const runs = [...(ciJobs.get("mysql") ?? "").matchAll(/^\s+- run: (vp test.*)$/gm)].map(
      ([, run]) => run,
    );

    expect(runs).toEqual([
      "vp test --project conformance:mysql --project integration:mysql --project better-auth:mysql",
    ]);
  });
});

// The servers CI tests against, and a developer can run, all in compose.yml (#806).
describe("CI's test databases", () => {
  // Each server's image: the newest Postgres, the newest and oldest MySQL and MariaDB, and the
  // ORM benchmarks' Postgres.
  const servers = {
    postgres: "postgres:17",
    mysql: "mysql:9.7",
    "mysql-8.4": "mysql:8.4",
    "mariadb-10.11": "mariadb:10.11",
    "mariadb-12.3": "mariadb:12.3",
    "postgres-bench": "postgres:17",
  };

  test("are compose.yml's servers, each pinned by its digest", () => {
    const images = [...composeServices].map(([name, { image }]) => [name, image.split("@")[0]]);

    expect(Object.fromEntries(images)).toEqual(servers);
    for (const [name, { image }] of composeServices) {
      expect(image, name).toMatch(/@sha256:[0-9a-f]{64}$/);
    }
  });

  // A stalled runner disk once slowed a whole MySQL run past its hook timeouts (#806). A test
  // database is thrown away, so nothing needs to survive a crash.
  test("keep their data in memory, and skip the work that makes writes survive a crash", () => {
    const postgres = composeServices.get("postgres");
    expect(postgres?.tmpfs).toBe("/var/lib/postgresql/data");
    for (const setting of ["fsync", "synchronous_commit", "full_page_writes"]) {
      expect(postgres?.command).toContain(`-c ${setting}=off`);
    }
    for (const [name, { image, tmpfs, command }] of composeServices) {
      if (image.startsWith("postgres:")) continue;
      expect(tmpfs, name).toBe("/var/lib/mysql");
      expect(command, name).toEqual(
        expect.arrayContaining(["--innodb-flush-log-at-trx-commit=0", "--innodb-doublewrite=OFF"]),
      );
      // MariaDB keeps no binary log unless asked to.
      if (image.startsWith("mysql:")) expect(command, name).toContain("--skip-log-bin");
    }
  });

  // Writes with fsync off, or to memory, would flatter every ORM's insert (#941).
  test("keep the benchmarks' data on disk, with the work that makes writes survive a crash", () => {
    const { tmpfs, command } = composeServices.get("postgres-bench")!;

    expect(tmpfs).toBeUndefined();
    expect(command).not.toMatch(/fsync|synchronous_commit|full_page_writes/);
  });

  // A service container starts before the first step, so the job waits for it with nothing to do.
  test("start in the background before setup-vp, and are waited for only when the tests need them", () => {
    const needs = {
      test: "vp test ",
      static: "vp run test:workerd",
      mysql: "vp test ",
      mariadb: "vp test ",
    };
    for (const [name, firstUse] of Object.entries(needs)) {
      const { services, steps } = parsedCiJobs.get(name)!;
      const runs = (start: string) => steps.findIndex(({ run }) => run?.startsWith(start));
      const order = [
        runs("scripts/databases.sh start "),
        steps.findIndex(({ uses }) => uses === "./.github/actions/setup-vp"),
        runs("scripts/databases.sh wait"),
        runs(firstUse),
      ];

      expect(services, name).toBeUndefined();
      expect(order, name).not.toContain(-1);
      expect(order, name).toEqual(order.toSorted((a, b) => a - b));
      expect(steps, name).toContainEqual({ if: "failure()", run: "scripts/databases.sh logs" });
    }
  });
});

// The ORM benchmarks' checks (#941), in a workflow of their own, since they run only when the
// benchmarks change. A runner is too noisy to time anything on.
describe("CI's benchmark checks", () => {
  const workflow = () => readFileSync(join(github, "workflows/benchmarks.yml"), "utf8");

  test("run when the benchmarks, their tests or the workflow change", () => {
    const { on } = parse(workflow()) as { on: Record<string, { paths: string[] }> };
    const paths = [
      "tools/benchmarks/**",
      "tests/benchmarks/**",
      ".github/workflows/benchmarks.yml",
    ];

    expect(on["pull_request"]?.paths).toEqual(paths);
    expect(on["push"]?.paths).toEqual(paths);
  });

  test("check what each ORM does, and time nothing", () => {
    expect(workflow()).toContain("- run: vp run bench:types\n");
    expect(workflow()).toContain("- run: vp run test:benchmarks\n");
    expect(workflow()).not.toContain("bench:compare");
  });
});

describe("CI's runs", () => {
  const settings = () => partsOf(join(github, "workflows/ci.yml")).settings;

  // Each push to main has its run's id for its group, so none cancels another, and each deploys.
  test("a new push to a pull request cancels the one before, but a push to main runs to the end", () => {
    expect(settings()).toContain(
      "concurrency:\n  group: ci-${{ github.event_name == 'pull_request' && github.ref || github.run_id }}\n  cancel-in-progress: true\n",
    );
  });
});

// The site is built once, by static, with no secrets; docs-deploy only deploys it (#243, #806).
describe("CI's docs deploy", () => {
  test("static builds the site on main and uploads it, from the whole history", () => {
    const job = ciJobs.get("static") ?? "";

    expect(job).toContain("- run: vp run docs:build\n");
    // 0 is falsy in an expression, so main's 0 must come last: `main && 0 || 1` always gives 1.
    expect(job).toContain(
      "fetch-depth: ${{ !(github.event_name == 'push' && github.ref == 'refs/heads/main') && 1 || 0 }}",
    );
    expect(job).toMatch(
      /if: github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'\n\s+uses: actions\/upload-artifact@[0-9a-f]{40}/,
    );
    expect(job).toContain("name: docs-site");
  });

  test("docs-deploy waits for check and deploys the docs-site artifact, with no build of its own", () => {
    const job = ciJobs.get("docs-deploy") ?? "";

    expect(job).toContain("needs: check\n");
    expect(job).toContain("name: docs-site");
    expect(job).not.toContain("docs:build");
    expect(job).not.toContain("setup-vp");
  });
});

// The oldest and newest MariaDB the /mysql adapter supports, each a server of its own (#698).
describe("CI's MariaDB databases", () => {
  const job = () => ciJobs.get("mariadb") ?? "";

  test("the mariadb job runs on compose.yml's mariadb-10.11 and mariadb-12.3, each on its own", () => {
    expect(job()).toMatch(/fail-fast: false/);
    expect(job()).toMatch(/service: \[mariadb-10\.11, mariadb-12\.3\]\n/);
    expect(job()).toContain('- run: scripts/databases.sh start "$SERVICE"\n');
  });

  // integration:mysql runs on MARIADB_URL's server only when MYSQL_URL is unset.
  test("names its server in MARIADB_URL alone, as check does beside the others", () => {
    expect(job()).toContain("MARIADB_URL: mysql://root@127.0.0.1:3306/arbor_test");
    expect(job()).not.toContain("MYSQL_URL");
    expect(ciJobs.get("check")).toContain("MARIADB_URL: mysql://root@127.0.0.1:3306/arbor_test");
  });

  test("runs the MariaDB projects, and only them, its results and coverage merged by check", () => {
    const runs = [...job().matchAll(/^\s+- run: (vp test.*)$/gm)].map(([, run]) => run);

    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatch(
      /^vp test --project conformance:mariadb --project integration:mysql --project better-auth:mariadb --coverage /,
    );
    expect(runs[0]).toMatch(
      /--reporter=blob --outputFile\.blob=blob\/.+\.json --reporter=github-actions/,
    );
    expect(job()).toMatch(/name: blob-mariadb-/);
  });
});

describe("CI's setup-vp action", () => {
  const action = () => readFileSync(join(github, "actions/setup-vp/action.yml"), "utf8");

  test("takes a Node version, and otherwise reads .node-version", () => {
    expect(action()).toMatch(/^ {2}node-version:\n/m);
    expect(action()).toContain("node-version: ${{ inputs.node-version }}");
    expect(action()).toContain("node-version-file: .node-version");
  });
});

// The packed package under one exactly pinned Bun, after the build as test:workerd is (#695).
describe("CI's Bun smoke test", () => {
  const staticJob = () => ciJobs.get("static") ?? "";

  test("runs in the static job, after the build and the pinned Bun's install", () => {
    const job = staticJob();
    const build = job.indexOf("- run: vp run build");
    const install = job.search(
      /- run: pnpm install --frozen-lockfile\n\s+working-directory: tools\/bun/,
    );
    const bun = job.indexOf("- run: vp run test:bun");

    expect(build).toBeGreaterThan(-1);
    expect(install).toBeGreaterThan(build);
    expect(bun).toBeGreaterThan(install);
  });

  test("runs one Bun, pinned exactly, which Dependabot keeps current", () => {
    const tool = JSON.parse(
      readFileSync(new URL("../../tools/bun/package.json", import.meta.url), "utf8"),
    ) as { devDependencies: Record<string, string> };
    const dependabot = readFileSync(join(github, "dependabot.yml"), "utf8");

    expect(tool.devDependencies["bun"]).toMatch(/^\d+\.\d+\.\d+$/);
    expect(dependabot).toMatch(/package-ecosystem: npm\n\s+directory: \/tools\/bun\n/);
  });
});
