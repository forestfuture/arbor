// A contender's result as plain objects, so two contenders' can be compared in full.

const idOf = (row: unknown) => Number((row as { id: number }).id);

/**
 * The result through JSON, so a Date is its text and a record is what its toJSON() gives. The
 * records of an association are sorted by their ids: no operation asks for them in an order, and
 * each contender loads them in its own. The result's own rows stay in the order they came.
 */
export function asPlain(result: unknown): unknown {
  return JSON.parse(JSON.stringify(result), function (this: unknown, key, value: unknown) {
    const isAssociation = Array.isArray(value) && !Array.isArray(this) && key !== "";
    return isAssociation ? value.toSorted((a, b) => idOf(a) - idOf(b)) : value;
  });
}
