// A Model's records as they're made in memory: one loaded from a row (`hydrate`), or a new one (`buildRecord`).
import { newRecord } from "./association-fields.ts";
import type { Executor } from "./executor.ts";
import { runLoadedCallbacks } from "./load-callbacks.ts";
import type { Model, ModelClass } from "./model.ts";
import { state } from "./record-state.ts";

/** Builds a persisted record of `model` from a row, running its `afterFind` and `afterInitialize`. */
export function hydrate<M extends Model>(
  model: ModelClass<M>,
  row: Record<string, unknown>,
  executor: Executor,
): M {
  const record = newRecord(model);
  record[state].belongTo(executor);
  record[state].loadRow(row);
  runLoadedCallbacks(record);
  return record;
}

/**
 * A new, unsaved record. Every attribute reads as null until assigned; defaults are
 * evaluated now and count as assigned, and so are the given attributes.
 */
export function buildRecord<M extends Model>(
  model: ModelClass<M>,
  attributes: Record<string, unknown>,
  executor: Executor,
  kept: Record<string, unknown> = {},
): M {
  const record = newRecord(model);
  record[state].belongTo(executor);
  record[state].build(attributes, kept);
  return record;
}
