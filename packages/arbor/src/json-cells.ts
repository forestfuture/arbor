// A stored cell as a JSON value carries it to its database (#20, #697, #775, #786): bytes as hex text, a datetime and a real in the forms its writer names, and any other cell as it is.
import { bytesAsHex } from "./binary-values.ts";
import { datetimeText, type DatetimeText } from "./datetime-text.ts";
import type { AttributeType } from "./metadata.ts";

/**
 * How a database is sent a real in a JSON value (#775): as a JSON `number`, or as its `text`, for
 * a database whose JSON parser can round a double its conversion from text keeps exact.
 * @unnamed
 */
export type RealsInJson = "number" | "text";

/** The forms a writer's database takes a datetime and a real in, in a JSON value. */
export interface CellForms {
  readonly datetimeText: DatetimeText;
  readonly realsInJson: RealsInJson;
}

/**
 * `cell`, a value stored as `storedType`, as a JSON value carries it in `forms`: bytes as hex, a
 * datetime's ISO text in its form, a real as a number or its text, and any other cell as it is.
 */
export function cellInJson(
  storedType: AttributeType,
  cell: unknown,
  { datetimeText: form, realsInJson }: CellForms,
): unknown {
  if (storedType === "datetime" && typeof cell === "string") return datetimeText(cell, form);
  if (storedType === "real" && realsInJson === "text" && typeof cell === "number") {
    return String(cell);
  }
  return bytesAsHex(cell);
}
