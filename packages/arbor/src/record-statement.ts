// RecordStatement: a record's save or destroy, prepared for `db.batch`.
import type { Model } from "./model.ts";
import type { SaveOptions } from "./validation-context.ts";

declare const recordType: unique symbol;

/** @internal The library's key for what `db.batch` needs from a RecordStatement. */
export const recordStatementParts = Symbol("recordStatementParts");

/**
 * A record's save or destroy in a batch: `b.save(user)`, `b.destroy(post)`. Unlike a
 * Statement, nothing is compiled yet: the record's validations and callbacks run when the batch
 * runs. It has no `then`, so it's never run by being awaited.
 */
export class RecordStatement<R extends Model = Model> {
  /** Type-only: the record's type, so a statement of one Model isn't taken for another's. */
  declare readonly [recordType]?: R;

  readonly #record: R;
  readonly #kind: "save" | "destroy";
  readonly #options: SaveOptions;

  /** @internal Use a Batch's `save` or `destroy`. */
  constructor(record: R, kind: "save" | "destroy", options: SaveOptions = {}) {
    this.#record = record;
    this.#kind = kind;
    this.#options = options;
  }

  /**
   * @internal What `db.batch` needs: the record, whether it's saved or destroyed, and a
   * save's options: the context it's validated in (#420), or that it isn't (#482).
   */
  get [recordStatementParts](): {
    record: R;
    kind: "save" | "destroy";
    options: SaveOptions;
  } {
    return { record: this.#record, kind: this.#kind, options: this.#options };
  }
}
