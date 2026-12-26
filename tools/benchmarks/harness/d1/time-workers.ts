// Times the operations on contenders' deployed Workers, one request at a time, each contender in turn.
import type { DataSize } from "../data-size.ts";
import {
  comparedWith,
  inputsFor,
  isWrite,
  type OperationName,
  operationNames,
} from "../operations.ts";
import { seededRandom, shuffled } from "../random.ts";
import type { D1Result, D1Run } from "../run-file.ts";
import { percentileOfWhole } from "../statistics.ts";
import type { TimeAnswer, TimeRequest } from "./messages.ts";

/** A deployed contender, with what its local check counted for each operation it has. */
export interface DeployedContender {
  name: string;
  url: string;
  sends: ReadonlyMap<OperationName, { queries: number; roundTrips: number }>;
}

type Timings = Pick<
  D1Run,
  "results" | "overLimit" | "regions" | "placements" | "roundTripMs" | "turnSeed"
>;

/**
 * The headers of a request to a deployed Worker. It names itself, since Cloudflare blocks some clients
 * that send only their library's default name to workers.dev.
 */
export const headersWith = (token: string) => ({
  authorization: `Bearer ${token}`,
  "user-agent": "arbor-bench",
});

/** How many requests for one operation may fail before its contender's times mean little. */
const allowedFailures = 2;

/** The least a time can be: 90 whole milliseconds can't tell less apart. */
const finestMs = 0.1;

/** One contender's turns at one operation. */
interface Turns {
  contender: DeployedContender;
  operation: OperationName;
  answers: TimeAnswer[];
  /** Requests that failed for going over a limit of the plan. */
  overLimit: number;
  /** Requests that failed for another reason. */
  failures: number;
}

interface Options {
  /** The raw binding first: the others are compared with it. */
  contenders: readonly DeployedContender[];
  data: DataSize;
  samples: number;
  token: string;
  /** Deletes what a write left when its request failed. */
  restore: () => Promise<void>;
  signal: AbortSignal;
  onProgress: (message: string) => void;
}

/** Cloudflare's error for a Worker that used more CPU time, or memory, than its plan allows. */
const isOverLimit = (status: number, body: string) => status >= 500 && /\b1102\b/.test(body);

type Reply = { answer: TimeAnswer; placement: string } | { failure: string; isOverLimit: boolean };

/** Asks the Worker to time the operation once. Only being stopped throws. */
async function send(
  { contender, operation }: Turns,
  input: TimeRequest["input"],
  { data, token, signal }: Options,
): Promise<Reply> {
  const request: TimeRequest = { ask: "time", operation, input };
  if (isWrite(operation)) request.lastSeededId = data.authors;
  try {
    const response = await fetch(contender.url, {
      method: "POST",
      headers: headersWith(token),
      body: JSON.stringify(request),
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    });
    const body = await response.text();
    if (!response.ok) {
      const failure = `${response.status} ${body.slice(0, 300)}`;
      return { failure, isOverLimit: isOverLimit(response.status, body) };
    }
    const placement = response.headers.get("cf-placement") ?? "not said";
    return { answer: JSON.parse(body) as TimeAnswer, placement };
  } catch (error) {
    signal.throwIfAborted();
    return { failure: String(error), isOverLimit: false };
  }
}

const isOver = ({ overLimit }: Turns) => overLimit > allowedFailures;

/** Every contender's turns at every operation it has. */
const allTurns = (contenders: readonly DeployedContender[]): Turns[] =>
  operationNames.flatMap((operation) =>
    contenders
      .filter(({ sends }) => sends.has(operation))
      .map((contender) => ({
        contender,
        operation,
        answers: [],
        overLimit: 0,
        failures: 0,
      })),
  );

export async function timeWorkers(options: Options): Promise<Timings> {
  const { contenders, data, samples, restore, signal, onProgress } = options;
  const turnSeed = Math.floor(Math.random() * 2 ** 32);
  const random = seededRandom(turnSeed);
  const turns = allTurns(contenders);
  const placements = new Set<string>();

  async function take(turn: Turns, input: TimeRequest["input"]): Promise<void> {
    const reply = await send(turn, input, options);
    if ("answer" in reply) {
      placements.add(reply.placement);
      if (!reply.answer.isFirst) turn.answers.push(reply.answer);
      return;
    }
    if (isWrite(turn.operation)) await restore();
    if (reply.isOverLimit) {
      turn.overLimit += 1;
      return;
    }
    turn.failures += 1;
    if (turn.failures > allowedFailures) {
      throw new Error(`${turn.contender.name}'s ${turn.operation} keeps failing: ${reply.failure}`);
    }
  }

  const inputs = new Map(
    operationNames.map((operation) => [operation, inputsFor(operation, data, samples, random)]),
  );
  for (let sample = 0; sample < samples; sample++) {
    for (const operation of operationNames) {
      const due = turns.filter((turn) => turn.operation === operation && !isOver(turn));
      for (const turn of shuffled(due, random)) {
        signal.throwIfAborted();
        await take(turn, inputs.get(operation)![sample]!);
      }
    }
    if ((sample + 1) % 10 === 0) onProgress(`Timed ${sample + 1} of ${samples}`);
  }
  return { turnSeed, placements: [...placements], ...timingsOf(turns, contenders[0]!) };
}

function timingsOf(turns: readonly Turns[], baseline: DeployedContender) {
  const answers = turns.flatMap((turn) => turn.answers);
  // The median, so one slow round trip doesn't change a timing it's taken off.
  const roundTripMs = percentileOfWhole(
    answers.map(({ tripMs }) => tripMs),
    50,
  );
  return {
    results: resultsOf(
      turns.filter((turn) => !isOver(turn)),
      baseline,
      roundTripMs,
    ),
    overLimit: turns
      .filter(isOver)
      .map(({ contender, operation }) => ({ contender: contender.name, operation })),
    regions: [...new Set(answers.map(({ region }) => region ?? "not said"))],
    roundTripMs,
  };
}

/** Each contender's figures, for the operations the raw binding has times for too. */
function resultsOf(
  turns: readonly Turns[],
  baseline: DeployedContender,
  roundTripMs: number,
): D1Result[] {
  const figures = turns.map(({ contender, operation, answers, overLimit, failures }) => {
    const times = answers.map(({ ms }) => ms);
    return {
      contender: contender.name,
      operation,
      samples: times.length,
      failed: overLimit + failures,
      p50Ms: Math.max(percentileOfWhole(times, 50) - roundTripMs, finestMs),
      p95Ms: Math.max(percentileOfWhole(times, 95) - roundTripMs, finestMs),
      queries: contender.sends.get(operation)!.queries,
      roundTrips: contender.sends.get(operation)!.roundTrips,
    };
  });
  return figures.flatMap((each) => {
    const compared = comparedWith(each.operation);
    const raw = figures.find(
      ({ contender, operation }) => contender === baseline.name && operation === compared,
    );
    if (raw === undefined) return [];
    return [
      {
        ...each,
        comparedWith: compared,
        doesMoreWork: compared !== each.operation,
        relative: {
          queries: each.queries / raw.queries,
          p50: each.p50Ms / raw.p50Ms,
          p95: each.p95Ms / raw.p95Ms,
        },
      },
    ];
  });
}
