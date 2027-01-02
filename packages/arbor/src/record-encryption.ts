// `record.encrypt()` (#651): encrypting a row's attributes again under the first key, or for the first time, without changing what the record holds.
import { type Attribute, attributeFor } from "./attribute.ts";
import { compileSelect, updateByKey } from "./compiler.ts";
import { cellParam } from "./condition-values.ts";
import type { Model, ModelClass } from "./model.ts";
import { keyConditions } from "./primary-key.ts";
import { state } from "./record-state.ts";
import type { Compare } from "./sql/tree.ts";

/** An attribute's cell as its row holds it, and as it's encrypted under the first key. */
interface Renewal {
  readonly attribute: Attribute;
  readonly held: unknown;
  readonly renewed: unknown;
}

/**
 * Encrypts `record`'s row again under the first key, each cell that isn't yet; resolves to
 * whether one wasn't. Each is written only over the cell it was read from, so a value written
 * since is never lost: the row is then left as it is, and still counts as one that wasn't.
 */
export async function encryptRow(record: Model): Promise<boolean> {
  const recordState = record[state];
  const model = record.constructor as ModelClass;
  const attributes = encryptedAttributes(model);
  const cells = recordState.loadedCells(attributes) ?? (await storedCells(record, attributes));
  if (cells === undefined) return false; // The row is gone.
  const renewals = attributes
    .map((attribute): Renewal => {
      const held = cells[attribute.column];
      return { attribute, held, renewed: attribute.renewed(held) };
    })
    .filter(({ held, renewed }) => held !== renewed);
  if (renewals.length === 0) return false;
  const sets = renewals.map(({ attribute, renewed }) => ({
    column: attribute.column,
    value: cellParam(attribute, renewed),
  }));
  const { tree } = updateByKey(model, sets, recordState.storedKey);
  const conditions = [tree.target.conditions[0], ...renewals.map(stillHeld)] as const;
  const guarded: typeof tree = { ...tree, target: { kind: "matching", conditions } };
  const [result] = await recordState.executor.write([{ tree: guarded, model }]);
  if (result?.rowsAffected === 1) {
    for (const { attribute, renewed } of renewals) recordState.replaceCell(attribute, renewed);
  }
  return true;
}

/** `model`'s encrypted attributes, or `TypeError` when it has none. */
function encryptedAttributes(model: ModelClass): Attribute[] {
  const attributes = [...model.attributeDefinitions]
    .filter(([, { encrypted }]) => encrypted !== undefined)
    .map(([name]) => attributeFor(model, name));
  if (attributes.length > 0) return attributes;
  throw new TypeError(`${model.name} has no encrypted attributes, so encrypt has nothing to write`);
}

/** The cells of `attributes` in `record`'s row now, or undefined when the row is gone. */
async function storedCells(
  record: Model,
  attributes: readonly Attribute[],
): Promise<Record<string, unknown> | undefined> {
  const { executor, storedKeyValue } = record[state];
  const model = record.constructor as ModelClass;
  const conditions = [keyConditions(model, storedKeyValue)];
  const names = attributes.map(({ name }) => name);
  const query = { model, conditions, order: [], limit: 1, select: names };
  const [row] = await executor.all(compileSelect(executor.writer, query));
  return row;
}

/** That the row still holds the cell its renewal was read from, whatever its column's collation ignores. */
function stillHeld({ attribute, held }: Renewal): Compare {
  const value = { kind: "column", column: attribute.column } as const;
  return {
    kind: "compare",
    operator: "=",
    left: { kind: "exactText", value },
    right: cellParam(attribute, held),
  };
}
