// The operations every contender performs, and what each is given. A contender's code for one follows its own documentation; the README describes what each does.

/** What each operation is given, the same for every contender. */
export interface Inputs {
  /** One author by its key. */
  "find-by-key": { id: number };
}

export type OperationName = keyof Inputs;

export const operationNames = ["find-by-key"] as const satisfies readonly OperationName[];
