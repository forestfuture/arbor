// The ORM benchmarks on D1 (#976): every contender's Worker on a small local database, doing the same work, and what each sends. Needs `vp run bench:install` first.
import { beforeAll, describe, expect, test } from "vite-plus/test";
import { checkOperation } from "../../tools/benchmarks/harness/check.ts";
import {
  d1Contenders,
  type D1Workers,
  startWorkers,
} from "../../tools/benchmarks/harness/d1/workers.ts";
import type { TimeAnswer } from "../../tools/benchmarks/harness/d1/messages.ts";
import {
  inputsFor,
  operationNames,
  type OperationName,
} from "../../tools/benchmarks/harness/operations.ts";
import { seededRandom } from "../../tools/benchmarks/harness/random.ts";
import { smallData } from "./small-run.ts";

const inputOf = (operation: OperationName) =>
  inputsFor(operation, smallData, 1, seededRandom(1))[0]!;

// The check compares each result and the rows left with the raw binding's, and the queries and round
// trips with those its contender.ts says.
describe("the contenders on D1", () => {
  let workers: D1Workers;

  beforeAll(async () => {
    workers = await startWorkers(smallData);
    return () => workers.dispose();
  });

  test.each(operationNames)("do the same work for %s", async (operation) => {
    const { contenders, database } = workers;
    const compared = operation === "create" ? ["d1", "arbor"] : [...d1Contenders.keys()];

    const queries = await checkOperation(contenders, operation, inputOf(operation), database);

    expect([...queries.keys()]).toEqual(compared);
  });

  test("load two levels in one round trip, except Prisma, which binds the posts' keys", async () => {
    const { contenders, database } = workers;
    await checkOperation(contenders, "load-two-levels", inputOf("load-two-levels"), database);

    const trips = contenders.map(({ name, roundTrips }) => [
      name,
      roundTrips.get("load-two-levels"),
    ]);

    expect(Object.fromEntries(trips)).toEqual({ d1: 1, arbor: 1, drizzle: 1, "prisma-7": 8 });
  });
});

describe("a contender's Worker, once deployed", () => {
  const token = { authorization: "Bearer a-token" };
  let workers: D1Workers;

  beforeAll(async () => {
    workers = await startWorkers(smallData, d1Contenders, { TOKEN: "a-token" }, token);
    return () => workers.dispose();
  });

  test.each([...d1Contenders.keys()])("times %s, and deletes what it wrote", async (name) => {
    const input = inputOf("insert");
    const request = { ask: "time", operation: "insert", input, lastSeededId: smallData.authors };

    const first = await workers.send(name, request, token);
    const second = await workers.send(name, request, token);

    expect(await first.json()).toMatchObject({ isFirst: true });
    const { ms, tripMs, isFirst } = (await second.json()) as TimeAnswer;
    expect(isFirst).toBe(false);
    expect([ms, tripMs].every(Number.isInteger)).toBe(true); // percentileOfWhole() relies on it
    expect(await workers.database.addedAuthors()).toEqual([]);
  });

  test("answers no one without the run's token", async () => {
    const request = { ask: "time", operation: "find-by-key", input: { id: 1 } };

    const without = await workers.send("d1", request);
    const withAnother = await workers.send("d1", request, { authorization: "Bearer another" });

    expect([without.status, withAnother.status]).toEqual([404, 404]);
  });
});

describe("a contender that does something else", () => {
  let workers: D1Workers;

  beforeAll(async () => {
    const folders = new Map([
      ["d1", d1Contenders.get("d1")!],
      ["wrong", new URL("./fixtures/d1-wrong/", import.meta.url)],
    ]);
    workers = await startWorkers(smallData, folders);
    return () => workers.dispose();
  });

  test("fails when it makes more round trips than it says", async () => {
    const check = workers.contenders[1]!.check("find-by-key", { id: 1 });

    await expect(check).rejects.toThrow(
      "wrong's find-by-key made 2 round trips, not the 1 its contender.ts says",
    );
  });

  test("fails when it stores a date in another form", async () => {
    const { contenders, database } = workers;

    const check = checkOperation(contenders, "insert", inputOf("insert"), database);

    await expect(check).rejects.toThrow("wrong's insert left other rows than d1's");
  });

  test("fails when it sends queries that aren't counted", async () => {
    const check = workers.contenders[1]!.check("load-1000", { after: 0 });

    await expect(check).rejects.toThrow("The benchmarks don't count D1's exec()");
  });
});
