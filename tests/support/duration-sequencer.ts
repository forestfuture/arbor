// The test files' recorded durations (test-durations.json: its path, its keys, reading it), and the sequencer that puts CI's test files in shards by them, so the shards take about as long as each other (#614), and runs the longest first (#806).
import { readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { BaseSequencer, type TestSpecification, type Vitest } from "vite-plus/test/node";

/** A test file in one project, and the seconds a recorded run took for it, if one did. */
export interface TimedFile {
  readonly key: string;
  readonly seconds: number | undefined;
}

/** The key a file's duration is recorded under: its project's name, then its path from that project's root. */
export const durationKey = (project: string, path: string) => `${project} ${path}`;

/** The seconds each test file took in a recorded run, by `durationKey`. */
export type Durations = Readonly<Record<string, number>>;

/** Where the recorded durations live, from the repo's root. */
export const durationsPath = "tests/support/test-durations.json";

/**
 * `files`, each with the seconds it counts as, the longest first (by key on a tie). A file with no
 * record counts as the median of the recorded ones. The order depends on the files and their
 * records, not on the order they come in.
 */
function longestFirst<File extends TimedFile>(
  files: readonly File[],
): { file: File; seconds: number }[] {
  const unrecordedSeconds = median(
    files.flatMap(({ seconds }) => (seconds === undefined ? [] : [seconds])),
  );
  return files
    .map((file) => ({ file, seconds: file.seconds ?? unrecordedSeconds }))
    .sort((a, b) => b.seconds - a.seconds || byCodePoint(a.file.key, b.file.key));
}

/**
 * `files` split into `count` shards of about equal recorded time: the longest first, each into the
 * shard with the least time so far (the first such shard on a tie). The split depends on the files
 * and their records, not on their order, so each shard can compute it for itself.
 */
export function balanceShards<File extends TimedFile>(
  files: readonly File[],
  count: number,
): File[][] {
  const shards = Array.from({ length: count }, () => ({ files: [] as File[], seconds: 0 }));
  for (const { file, seconds } of longestFirst(files)) {
    const lightest = shards.reduce((least, shard) =>
      shard.seconds < least.seconds ? shard : least,
    );
    lightest.files.push(file);
    lightest.seconds += seconds;
  }
  return shards.map((shard) => shard.files);
}

/** Orders keys as `<` compares them, the same on every platform. */
export const byCodePoint = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The middle of `values` once sorted, or 1 when there are none. */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 1;
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/**
 * Vitest's own sequencer, but `--shard` splits the files by their recorded durations
 * (`balanceShards`) instead of by a hash of each path, and the files run the longest first.
 */
export class DurationSequencer extends BaseSequencer {
  /** The recorded durations, read when first needed: `--shard` needs them twice. */
  #durations: Durations | undefined;

  /** `durations` replaces the recorded ones, for tests. */
  constructor(ctx: Vitest, durations?: Durations) {
    super(ctx);
    this.#durations = durations;
  }

  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { count, index } = this.ctx.config.shard!;
    return balanceShards(this.#timed(files), count)[index - 1]!.map(({ spec }) => spec);
  }

  /**
   * The longest recorded files first. Vitest's own order needs its cache of earlier runs, which a
   * CI runner doesn't have, so its slowest file could start last and keep its shard waiting (#806).
   * A local run follows the record too, so it no longer starts with the files that failed last.
   */
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    return longestFirst(this.#timed(files)).map(({ file }) => file.spec);
  }

  /** Each file with its key and recorded seconds. */
  #timed(files: TestSpecification[]) {
    const durations = (this.#durations ??= readDurations(this.ctx.config.root));
    return files.map((spec) => {
      const key = keyOf(spec);
      return { key, seconds: durations[key], spec };
    });
  }
}

/**
 * A file's key, from its path as Vitest's reports name it: from its project's root, with `/`
 * between folders on every platform.
 */
function keyOf(spec: TestSpecification): string {
  const path = relative(spec.project.config.root, spec.moduleId).split(sep).join("/");
  return durationKey(spec.project.name, path);
}

function readDurations(root: string): Durations {
  return JSON.parse(readFileSync(join(root, durationsPath), "utf8")) as Durations;
}
