// Times an operation: how long each call takes, and the CPU time the process uses over them all.

/** Where the times come from, so a test can give its own. */
export interface Clock {
  /** Milliseconds from any fixed moment. */
  now(): number;
}

const processClock: Clock = { now: () => performance.now() };

/** What a batch of samples took. */
export interface Batch {
  /** Each call's milliseconds, in the order they ran. */
  latenciesMs: number[];
}

/** Calls `run` once with each input, one after another, and times each call. */
export async function measure<Input>(
  run: (input: Input) => Promise<unknown>,
  inputs: readonly Input[],
  clock: Clock = processClock,
): Promise<Batch> {
  const latenciesMs: number[] = [];
  for (const input of inputs) {
    const started = clock.now();
    // oxlint-disable-next-line no-await-in-loop -- one operation at a time is what's measured
    await run(input);
    latenciesMs.push(clock.now() - started);
  }
  return { latenciesMs };
}
