// Destroying through an association (#353): which records an owner's `dependent: "destroy"` is destroying, and by which foreign key, so they leave that owner's counter and timestamps alone.
import type { Model } from "./model.ts";
import { isSameNames, type PrimaryKey } from "./primary-key.ts";

/**
 * The foreign key of the association each record is being destroyed through, by its owner's
 * `dependent: "destroy"`: that owner is deleted with it, so its counter isn't changed.
 * Not request state: set only while a destroy is prepared.
 */
const destroyedThrough = new WeakMap<Model, PrimaryKey>();

/**
 * Whether `record` is being destroyed through its owner's association by `foreignKey`, whose
 * owner is deleted with it, so it doesn't touch that owner either (#353).
 */
export function isDestroyedThrough(record: Model, foreignKey: PrimaryKey): boolean {
  const through = destroyedThrough.get(record);
  return through !== undefined && isSameNames(through, foreignKey);
}

/** Prepares `record`'s destroy through its owner's association, whose `foreignKey` is given. */
export async function destroyingThrough<T>(
  record: Model,
  foreignKey: PrimaryKey,
  prepare: () => Promise<T>,
): Promise<T> {
  destroyedThrough.set(record, foreignKey);
  try {
    return await prepare();
  } finally {
    destroyedThrough.delete(record);
  }
}
