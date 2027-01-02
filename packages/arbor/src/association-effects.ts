// What a save or destroy writes through its record's associations, and in what order: autosaves, a replaced hasOne record, touches and dependents, around the record's own write.
import { autosavedAfter } from "./autosave.ts";
import { assemble, linkOwner, prepareAfter, prepareBefore } from "./autosave-plan.ts";
import { prepareReplacement, withRemoval } from "./has-one-replacement.ts";
import { forgetLinks, requireSharedBeforeSave, requireSharedWhenWritten } from "./join-links.ts";
import { leaveToAutosaves, touchesOf, touchesOfSave } from "./association-touch.ts";
import { noDependents, prepareDependents } from "./dependents.ts";
import type { Model } from "./model.ts";
import { state } from "./record-state.ts";
import { combine, inGroup, stageOf, type PreparedWrite, type Ready } from "./unit-of-work.ts";
import type { Claimed, DestroyPlan, Planners, SavePlan } from "./write-plans.ts";

/** Why a save won't be written: a record it autosaves was refused. */
type SaveRefusal = Exclude<SavePlan, Ready>;

/** Why a destroy won't be written: a restriction on its dependents refused it. */
type DestroyRefusal = Extract<DestroyPlan, { status: "restricted" }>;

/**
 * A save's association effects, the first part prepared: the records it autosaves before its
 * record. The record's before-callbacks run next, then `plan` prepares the rest around its write.
 */
interface SaveEffects {
  status: "ready";
  /** Whether the save inserts its record: read once, after the records it points at are prepared. */
  isInsert: boolean;
  /**
   * The save's plan around the record's own write, which `ownWrite` builds when the record's
   * stage runs, once the record points at the records saved before it.
   */
  plan(ownWrite: () => PreparedWrite): Promise<SavePlan>;
}

/**
 * What saving `record` writes through its associations, prepared before its before-callbacks run:
 * the new records it points at (its belongsTo records), whose keys it needs. A record one of
 * them refused refuses the save. Its records join the batch that writes `record`, at every
 * level, except where a key the database generates has to be written first: a new record it
 * points at is then written a batch before it, and the records saved after it a batch after.
 * Those on another database (#228) are written there, by the association.
 */
export async function saveEffects(
  record: Model,
  claimed: Claimed,
  planners: Planners,
): Promise<SaveEffects | SaveRefusal> {
  const before = await prepareBefore(record, claimed, planners);
  if ("status" in before) return before;
  const isInsert = record[state].isNew;
  return {
    status: "ready",
    isInsert,
    async plan(ownWrite) {
      // Once its owner's callbacks, its record's and its own have run, which may change a key.
      requireSharedBeforeSave(record);
      // A hasOne's new record removes the one it replaces in the batch that writes it, before it,
      // but after any new record whose key the database generates (#40).
      const removal = await prepareReplacement(record, claimed, planners);
      // Before the touches: a hasOne doesn't touch the records its own autosaves write (#497).
      leaveToAutosaves(autosavedAfter(record, claimed), claimed);
      const touches = await touchesOfSave(record, isInsert, claimed);
      const own = stageOf(record, [record], () => {
        // Once nothing can refuse the save, just before its write is built.
        linkOwner(record, before);
        // Again, now that its owner and its records are linked and have any key the database gave.
        requireSharedWhenWritten(record);
        return [ownWrite(), ...touches, whenCommitted(() => forgetLinks(record))];
      });
      const after = await prepareAfter(record, claimed, planners);
      if (!Array.isArray(after)) return after;
      return withRemoval(assemble(record, own, before, after), removal, record);
    },
  };
}

/**
 * A destroy's association effects, the first part prepared: its dependents. The record's
 * around-callbacks start next, then `plan` prepares the rest around its write.
 */
interface DestroyEffects {
  status: "ready";
  /** The destroy's plan around the record's own write, `ownWrite`, already built. */
  plan(ownWrite: PreparedWrite): Promise<Ready>;
}

/**
 * What destroying `record` writes through its associations, prepared once `beforeDestroy` has
 * run: its `dependent:` strategies, or the restriction that refuses it. A record that was never
 * saved has no dependents and touches nothing.
 */
export async function destroyEffects(
  record: Model,
  claimed: Claimed,
  planners: Planners,
): Promise<DestroyEffects | DestroyRefusal> {
  const dependents = record[state].isNew
    ? noDependents
    : await prepareDependents(record, claimed, planners);
  if (dependents.status !== "ready") return dependents;
  return {
    status: "ready",
    async plan(ownWrite) {
      // Read again: the record's around-callbacks have run up to its write since.
      const touches = record[state].isNew ? [] : await touchesOf(record, "destroy", claimed);
      const own = stageOf(record, [record], () => [ownWrite, ...touches]);
      // Dependents first: their records go before the owner's row, which they may point at. Those
      // on another database (#228) are written there, before it.
      const stages = inGroup(combine([[dependents.here], [own]]), record);
      return { status: "ready", stages, before: dependents.elsewhere, after: [] };
    },
  };
}

/** A write of no statements, whose `commit` is run with its batch's. */
function whenCommitted(commit: () => void): PreparedWrite {
  return { statements: [], commit, after: async () => {} };
}
