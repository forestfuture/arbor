// What preparing a save or destroy gives back: its plan, or why it's refused, the records already part of the write, and the error a refusal throws.
import { RecordInvalid, RecordNotDestroyed, RecordNotSaved } from "./errors.ts";
import type { Model } from "./model.ts";
import type { Ready } from "./unit-of-work.ts";

/** A save refused because a record it destroys (marked for destruction, #37) refused its destroy. */
export interface NotDestroyed {
  status: "notDestroyed";
  reason: string;
}

/** A save, prepared: every before-callback has run, autosaved records' included. */
export type SavePlan =
  | Ready
  | { status: "invalid" }
  | { status: "aborted"; reason: string }
  | NotDestroyed;

/** A destroy, prepared: `beforeDestroy` and its dependents' callbacks and checks have run. */
export type DestroyPlan =
  | Ready
  | { status: "aborted"; reason: string }
  | { status: "restricted"; reason: string };

/**
 * Records already part of the write being prepared, so a batch writes each record once: one
 * saved through its owner's autosave isn't saved again, nor is a record listed twice.
 */
export type Claimed = Set<Model>;

/**
 * The lifecycle's planners, which the association modules call for the records a write writes
 * through them. They're passed in, so the modules the lifecycle imports to plan a write don't
 * import it back themselves (other modules they use still do, at run time).
 */
export interface Planners {
  /** A record's save, validated first. */
  save(record: Model, claimed: Claimed): Promise<SavePlan>;
  /** A record's save, already validated with its owner, or saved without (#482). */
  write(record: Model, claimed: Claimed): Promise<SavePlan>;
  /** A record's destroy. */
  destroy(record: Model, claimed: Claimed): Promise<DestroyPlan>;
}

/** The error a refused save or destroy throws where there's no `false` to return. */
export function refusalError(
  record: Model,
  plan: Exclude<SavePlan | DestroyPlan, Ready>,
  kind: "save" | "destroy",
): Error {
  if (plan.status === "invalid") return new RecordInvalid(record);
  if (plan.status === "notDestroyed") return new RecordNotDestroyed(plan.reason);
  return kind === "save" ? new RecordNotSaved(plan.reason) : new RecordNotDestroyed(plan.reason);
}
