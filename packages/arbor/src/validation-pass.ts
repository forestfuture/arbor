// A validation pass (#343): one record's validation and those of the records validated with it, at every level, each validated once, and a cycle ended.
import { validation, type Validity } from "./lifecycle.ts";
import type { Claimed } from "./write-plans.ts";
import { modelOf, type Model, type ModelClass } from "./model.ts";
import { keyIdentity } from "./primary-key.ts";
import { state } from "./record-state.ts";
import { customContextOf, type ValidationContexts } from "./validation-context.ts";

/**
 * One validation of a record, and of the records validated with it at every level: what each
 * came to, so a record that `validatesAssociated` and autosave both validate is validated once,
 * and the records still being validated, so a cycle ends.
 */
export interface ValidationPass {
  readonly validities: Map<Model, Validity>;
  /** The records being validated. */
  readonly inProgress: Set<Model>;
  /** The rows of those that are saved and unchanged, by Model: a load gives a copy of one. */
  readonly rowsInProgress: Map<ModelClass, Set<unknown>>;
  /** The associations `validatesAssociated` reported invalid, by owner: autosave doesn't again. */
  readonly reportedInvalid: Map<Model, Set<string>>;
  /**
   * The custom context the pass's records are validated in, as given (#51), if it has one;
   * otherwise each is validated in its own, `"create"` or `"update"`.
   */
  readonly customContext: ValidationContexts | undefined;
}

/**
 * A pass for validating a record, in `context` if given, and the records validated with it,
 * which share the context only if it's custom.
 */
export function newPass(context?: ValidationContexts): ValidationPass {
  return {
    customContext: customContextOf(context),
    validities: new Map(),
    inProgress: new Set(),
    rowsInProgress: new Map(),
    reportedInvalid: new Map(),
  };
}

/** Runs `validate` with `record` marked as being validated in `pass`, in `context` (#51). */
export async function whileValidating<T>(
  pass: ValidationPass,
  record: Model,
  context: ValidationContexts,
  validate: () => Promise<T>,
): Promise<T> {
  return whileInProgress(pass, record, async () => {
    const outer = record[state].validationContext;
    record[state].validationContext = context;
    try {
      return await validate();
    } finally {
      record[state].validationContext = outer;
    }
  });
}

/**
 * Runs `validate` with `record` in progress in `pass`, so a record that points back at it doesn't
 * validate it. It sets no validation context, so a save that skips its record's own validations
 * (#482) calls it directly.
 */
export async function whileInProgress<T>(
  pass: ValidationPass,
  record: Model,
  validate: () => Promise<T>,
): Promise<T> {
  const row = rowOf(record);
  pass.inProgress.add(record);
  if (row) rowsOf(pass, row.model).add(row.key);
  try {
    return await validate();
  } finally {
    pass.inProgress.delete(record);
    if (row) rowsOf(pass, row.model).delete(row.key);
  }
}

/** Whether `record` is being validated in `pass`, or is an unchanged copy of a row that is. */
function isInProgress(pass: ValidationPass, record: Model): boolean {
  if (pass.inProgress.has(record)) return true;
  const row = rowOf(record);
  return row !== undefined && rowsOf(pass, row.model).has(row.key);
}

/**
 * A saved record's Model and key, while it has no unsaved changes: a copy with changes of its
 * own is validated for them.
 */
function rowOf(record: Model): { model: ModelClass; key: unknown } | undefined {
  const recordState = record[state];
  const key = recordState.isNew ? undefined : recordState.storedKeyValue;
  if (key === undefined || key === null || record.isChanged()) return undefined;
  return { model: modelOf(record), key: keyIdentity(key) };
}

function rowsOf(pass: ValidationPass, model: ModelClass): Set<unknown> {
  let rows = pass.rowsInProgress.get(model);
  if (rows === undefined) pass.rowsInProgress.set(model, (rows = new Set()));
  return rows;
}

/**
 * A record's validity, validated once per pass. One still being validated higher up counts as
 * valid, so `validatesAssociated` on both sides of an association, or through an inverse, ends.
 * `validate` is how: `validation`, unless it skips its own (#482).
 */
export async function validityOf(
  record: Model,
  claimed: Claimed,
  pass: ValidationPass,
  validate = validation,
): Promise<Validity> {
  if (isInProgress(pass, record)) return "valid";
  let validity = pass.validities.get(record);
  if (validity === undefined) {
    validity = await validate(record, claimed, pass);
    pass.validities.set(record, validity);
  }
  return validity;
}
