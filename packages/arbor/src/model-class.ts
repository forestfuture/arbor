// Whether a value is a Model class: an association's target, or the Model it goes through, must be one.
import { Model, type ModelClass } from "./model.ts";

/** Whether `value` is a Model class. */
export function isModelClass(value: unknown): value is ModelClass {
  return typeof value === "function" && value.prototype instanceof Model;
}
