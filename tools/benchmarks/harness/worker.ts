// The process one contender runs in: opens it, then performs each operation the harness asks for (contender-process.ts), until the harness disconnects.
import type { Request, Response } from "./contender-process.ts";
import type { OpenContender, Operation } from "./contender.ts";
import { countQueries } from "./count-queries.ts";
import { measure } from "./measure.ts";

const [name, poolSize] = process.argv.slice(2);
const module = new URL(`../contenders/${name}/contender.ts`, import.meta.url).href;
const { open } = (await import(module)) as { open: OpenContender };
const contender = open(process.env["DATABASE_URL"]!, Number(poolSize));

async function answer(request: Request): Promise<Response> {
  // The input is the named operation's: the harness's types tie the two together, not the message's.
  const operation = contender.operations[request.operation] as Operation<unknown>;
  if (request.kind === "measure") {
    return { answer: await measure((input) => operation.run(input), request.inputs) };
  }
  const { result, queries } = await countQueries(module, () => operation.run(request.input));
  return { answer: { result: operation.plain?.(result as never) ?? result, queries } };
}

process.on("message", (request: Request) => {
  answer(request).then(
    (response) => process.send!(response),
    (error: unknown) =>
      process.send!({ error: error instanceof Error ? String(error.stack) : String(error) }),
  );
});
process.once("disconnect", () => void contender.close());
process.send!({ answer: undefined });
