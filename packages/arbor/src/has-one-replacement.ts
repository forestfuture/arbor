// Replacing a hasOne's record (#40): what a new record does to the old one, by `dependent:`, written in one batch with the new one.
import { withClaimedRecords } from "./around-callbacks.ts";
import { requireWritable } from "./readonly-records.ts";
import { compileDelete } from "./compiler.ts";
import { NotNullViolation, RecordNotSaved } from "./errors.ts";
import { refusalError, type Claimed, type Planners } from "./write-plans.ts";
import { modelOf, type Model } from "./model.ts";
import { isSameKey } from "./primary-key.ts";
import { state } from "./record-state.ts";
import type { ResolvedAssociation } from "./resolved-association.ts";
import {
  combine,
  inGroup,
  runStages,
  stageOf,
  stagesOf,
  type PreparedWrite,
  type Ready,
} from "./unit-of-work.ts";

/**
 * A saved owner's new hasOne record, and the record it replaces: the one loaded then, none
 * (`null`), or `undefined` when nothing was loaded, so it's read when the new record is written.
 */
interface Replacement {
  owner: Model;
  association: ResolvedAssociation;
  replaced: Model | null | undefined;
}

/** Each new hasOne record still to replace its owner's old one. Not request state. */
const replacing = new WeakMap<Model, Replacement>();

/**
 * The record `owner`'s hasOne holds now, which a new one replaces: an unsaved one built through it
 * passes on the record it was to replace.
 */
function replacedBy(owner: Model, association: ResolvedAssociation): Model | null | undefined {
  const loaded = owner[state].associations.get(association.name);
  if (loaded === undefined) return undefined;
  const record = loaded.value as Model | null;
  if (record === null || !record[state].isNew) return record;
  const replacement = replacing.get(record);
  return replacement === undefined ? null : replacement.replaced;
}

/** `replacedBy`, and an unsaved record built through the association stops replacing it. */
function takeReplaced(owner: Model, association: ResolvedAssociation): Model | null | undefined {
  const replaced = replacedBy(owner, association);
  const loaded = owner[state].associations.get(association.name)?.value as Model | null | undefined;
  if (loaded !== undefined && loaded !== null) replacing.delete(loaded);
  return replaced;
}

/**
 * `record` made the owner's hasOne record: on a saved owner, it replaces the record the
 * association held when it's written, and a record built through the association before it no
 * longer does. Returns what gives the association's built record and `record` back what they
 * replaced before, for a `set` that fails.
 */
export function adoptReplacing(
  owner: Model,
  association: ResolvedAssociation,
  record: Model,
): () => void {
  const [built] = owner[state].autosaves.built(association.name);
  const builtReplacement = built === undefined ? undefined : replacing.get(built);
  const own = replacing.get(record);
  const replaced = takeReplaced(owner, association);
  if (!owner[state].isNew) replacing.set(record, { owner, association, replaced });
  return () => {
    replacing.delete(record);
    if (own !== undefined) replacing.set(record, own);
    if (built !== undefined && builtReplacement !== undefined) {
      replacing.set(built, builtReplacement);
    }
  };
}

/**
 * What writing `record` does to the record it replaces, prepared: its destroy, delete or
 * nullify, by the association's `dependent:`, for the same batch as `record`'s own write, before
 * it. Undefined when it replaces nothing.
 */
export async function prepareReplacement(
  record: Model,
  claimed: Claimed,
  planners: Planners,
): Promise<Ready | undefined> {
  const replacement = replacing.get(record);
  if (replacement === undefined) return undefined;
  const old = await replacedRecord(record, replacement);
  if (old === null) {
    replacing.delete(record);
    return undefined;
  }
  const removal = await prepareRemoval(old, replacement.association, claimed, planners);
  const done = stageOf(record, [], () => [
    { statements: [], commit: () => replacing.delete(record), after: async () => {} },
  ]);
  return { ...removal, stages: combine([removal.stages, [done]]) };
}

/**
 * A save's plan with `removal` written in the batch that writes `record`, before it: after any
 * new record it points at whose key the database generates, which is written a batch earlier.
 */
export function withRemoval(plan: Ready, removal: Ready | undefined, record: Model): Ready {
  if (removal === undefined) return plan;
  const own = plan.stages.findIndex((stage) => stage.records.includes(record));
  const stages = [
    ...plan.stages.slice(0, own),
    ...combine([removal.stages, plan.stages.slice(own)]),
  ];
  return {
    status: "ready",
    stages: inGroup(stages, record),
    before: [...removal.before, ...plan.before],
    after: [...plan.after, ...removal.after],
  };
}

/**
 * A hasOne's `set(null)`: on a saved owner, the record the association holds removed now, by
 * `dependent:`; then no record built through it replaces that record any more. A removal that
 * throws changes nothing.
 */
export async function clearReplacing(
  owner: Model,
  association: ResolvedAssociation,
  planners: Planners,
): Promise<void> {
  if (!owner[state].isNew) {
    const replacement = { owner, association, replaced: replacedBy(owner, association) };
    await removeReplaced(replacement, planners);
  }
  takeReplaced(owner, association);
}

/** `set(null)` on a saved owner: the record it replaces removed now, by `dependent:`. */
async function removeReplaced(replacement: Replacement, planners: Planners): Promise<void> {
  const old = await replacedRecord(null, replacement);
  if (old === null) return;
  await withClaimedRecords(async (claimed) => {
    const removal = await prepareRemoval(old, replacement.association, claimed, planners);
    await runStages(stagesOf(removal), "set() needs its records");
  });
}

/**
 * The saved record `record` replaces: the one known when it was given to the association, or the
 * owner's first one now. None when that's `record` itself.
 */
async function replacedRecord(
  record: Model | null,
  { owner, association, replaced }: Replacement,
): Promise<Model | null> {
  const found =
    replaced !== undefined
      ? replaced
      : await association.firstLinkedTo(owner[state].executor, association.keyOf(owner));
  if (found === null || found === record || found[state].isNew || found[state].isDestroyed) {
    return null;
  }
  if (record !== null && !record[state].isNew && isSameRow(found, record)) return null;
  return found;
}

/** Whether two saved records of one Model are the same row. */
function isSameRow(one: Model, other: Model): boolean {
  return modelOf(one) === modelOf(other) && isSameKey(one[state].storedKey, other[state].storedKey);
}

/** The old record's removal: destroyed, deleted, or else nullified. */
async function prepareRemoval(
  old: Model,
  association: ResolvedAssociation,
  claimed: Claimed,
  planners: Planners,
): Promise<Ready> {
  const { dependent } = association.definition;
  if (dependent === "destroy") {
    const plan = await planners.destroy(old, claimed);
    if (plan.status !== "ready") throw refusalError(old, plan, "destroy");
    return plan;
  }
  if (dependent === "delete") {
    if (claimed.has(old)) return { status: "ready", stages: [], before: [], after: [] };
    claimed.add(old);
    const deletion = compileDelete(modelOf(old), old[state].storedKey);
    const write: PreparedWrite = {
      statements: [deletion],
      commit: () => old[state].markDestroyed(),
      after: async () => {},
    };
    return { status: "ready", stages: [stageOf(old, [old], () => [write])], before: [], after: [] };
  }
  return nullify(old, association, claimed, planners);
}

/**
 * The old record with its foreign key, and with `as` its type (#60), set to null, saved: validated, with its callbacks. One that
 * can't be saved, refused or by a NOT NULL foreign key, throws `RecordNotSaved`, and
 * nothing is written; one refused before writing keeps its key.
 */
async function nullify(
  old: Model,
  association: ResolvedAssociation,
  claimed: Claimed,
  planners: Planners,
): Promise<Ready> {
  // Refused before it's unlinked, so a read-only record keeps its key (#358).
  requireWritable(old, "save");
  const restore = unlinkInMemory(old, association);
  const plan = await planners.save(old, claimed);
  if (plan.status === "ready") return undoneOnFailure(plan, old, association, restore);
  restore();
  throw new RecordNotSaved(failedToRemove(association.name));
}

/**
 * Sets the old record's foreign key, and with `as` its type (#60), to null, and returns what
 * gives them back.
 */
function unlinkInMemory(old: Model, association: ResolvedAssociation): () => void {
  const { name, targetAttributes } = association;
  const write = (attribute: string, value: unknown) =>
    targetAttributes.includes(attribute)
      ? old[state].writeKey(attribute, value, name)
      : old[state].write(attribute, value);
  const before = association.nullifiedAttributes.map(
    (each): [attribute: string, value: unknown] => [each, old[state].read(each)],
  );
  for (const [attribute] of before) write(attribute, null);
  return () => {
    for (const [attribute, value] of before) write(attribute, value);
  };
}

/**
 * A nullify's plan whose batch, if it fails, gives the old record its key and type back (`restore`), and turns the
 * database refusing its null foreign key into `RecordNotSaved`.
 */
function undoneOnFailure(
  plan: Ready,
  old: Model,
  association: ResolvedAssociation,
  restore: () => void,
): Ready {
  const { name, targetAttributes } = association;
  // The database doesn't say which statement failed, so in a `db.batch` that also writes a null
  // into this column, that write's violation reads as this one; the original is the `cause`.
  const failed = (error: unknown) => {
    restore();
    const refused =
      error instanceof NotNullViolation &&
      error.table === modelOf(old).table &&
      error.attributes.some((each) => targetAttributes.includes(each));
    return refused ? new RecordNotSaved(failedToRemove(name), { cause: error }) : undefined;
  };
  const stages = plan.stages.map((stage) => ({
    ...stage,
    writes: () =>
      stage.writes().map((write) => ({
        ...write,
        // Its own hook too: a write of the old record's may undo something of its own.
        failed: (error: unknown) => failed(error) ?? write.failed?.(error),
      })),
  }));
  return { ...plan, stages };
}

/** The message for an old record that can't be nullified. */
function failedToRemove(name: string): string {
  return (
    `Failed to remove the existing associated ${name}. ` +
    "The record failed to save after its foreign key was set to null."
  );
}
