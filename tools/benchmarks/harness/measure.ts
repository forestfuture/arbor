// Times an operation: how long each call takes, and the CPU time the process uses over them all.

/** Where the times come from, so a test can give its own. */
export interface Clock {
  /** Milliseconds from any fixed moment. */
  now(): number;
  /** The CPU time this process has used so far, in milliseconds: its own and the system's for it. */
  cpu(): number;
}

const processClock: Clock = {
  now: () => performance.now(),
  cpu() {
    const { user, system } = process.cpuUsage();
    return (user + system) / 1000;
  },
};

/** What a batch of samples took. */
export interface Batch {
  /** Each call's milliseconds, in the order they ran. */
  latenciesMs: number[];
  /** The CPU time of them all. */
  cpuMs: number;
}

export interface MeasureOptions {
  /** How many of the first calls only warm up, and aren't timed: none by default. */
  untimed?: number;
  clock?: Clock;
}

/** Calls `run` once with each input, one after another, and times each call. */
export async function measure<Input>(
  run: (input: Input) => Promise<unknown>,
  inputs: readonly Input[],
  { untimed = 0, clock = processClock }: MeasureOptions = {},
): Promise<Batch> {
  for (const input of inputs.slice(0, untimed)) await run(input);
  const latenciesMs: number[] = [];
  const cpuStarted = clock.cpu();
  for (const input of inputs.slice(untimed)) {
    const started = clock.now();
    await run(input);
    latenciesMs.push(clock.now() - started);
  }
  return { latenciesMs, cpuMs: clock.cpu() - cpuStarted };
}
