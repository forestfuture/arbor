// The process one contender runs in: opens it, then performs each operation the harness asks for (contender-process.ts), until the harness disconnects.
import type { Request, Response } from "./contender-process.ts";
import type { OpenContender, Operation } from "./contender.ts";
import { asPlain } from "./plain.ts";
import { countQueries } from "./count-queries.ts";
import { measure } from "./measure.ts";

const { open } = (await import(process.argv[2]!)) as { open: OpenContender };
const contender = open(process.env["DATABASE_URL"]!);

async function answer(request: Request): Promise<Response> {
  // The harness pairs each operation with its own inputs (operations.ts), which a message can't say.
  const operation = contender.operations[request.operation] as Operation<unknown>;
  if (request.kind === "measure") {
    const { inputs, untimed } = request;
    return { answer: await measure((input) => operation.run(input), inputs, { untimed }) };
  }
  const { result, queries } = await countQueries(() => operation.run(request.input));
  const plain = asPlain((await operation.plain?.(result)) ?? result);
  return { answer: { result: plain, queries, expectedQueries: operation.queries } };
}

process.on("message", (request: Request) => {
  answer(request).then(
    (response) => process.send!(response),
    (error: unknown) =>
      process.send!({ error: error instanceof Error ? String(error.stack) : String(error) }),
  );
});
process.once("disconnect", () => void contender.close());
process.send!({ performs: Object.keys(contender.operations) });
