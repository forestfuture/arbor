// The check a mapped Model gets on first use (#748): an attribute of a type that fits for each of Better Auth's fields, and a key that holds Better Auth's IDs, or one error naming every misfit.
import { InvalidModel, type AttributeType } from "@forestfuture/arbor";
import type { BetterAuthOptions } from "better-auth";
import type { BetterAuthDBSchema, DBFieldAttribute } from "better-auth/db";
import {
  fieldNameOf,
  isKeyReference,
  type ModelClass,
  type ServedTable,
  type ServedTables,
} from "./tables.ts";

/**
 * The types a key can hold Better Auth's IDs in: an integer under `"serial"`, text or a UUID
 * under `"uuid"`, and text otherwise, since Better Auth's own IDs aren't UUIDs.
 */
function keyTypes(options: BetterAuthOptions): readonly AttributeType[] {
  const strategy = options.advanced?.database?.generateId;
  if (strategy === "serial") return ["integer"];
  return strategy === "uuid" ? ["string", "uuid"] : ["string"];
}

/** The attribute types that hold a field's values: a reference to a key, as the key does. */
function fittingTypes(field: DBFieldAttribute, options: BetterAuthOptions) {
  const { type } = field;
  if (isKeyReference(field)) return keyTypes(options);
  if (Array.isArray(type)) return ["string"];
  switch (type) {
    case "string":
      return ["string"];
    case "number":
      return ["integer", "real", "decimal"];
    case "boolean":
      return ["boolean"];
    case "date":
      return ["datetime"];
    default:
      return ["json"];
  }
}

/** Types as a reader lists them: `integer, real or decimal`. */
function listed(types: readonly string[]): string {
  return types.length === 1 ? types[0]! : `${types.slice(0, -1).join(", ")} or ${types.at(-1)}`;
}

/**
 * What's wrong with the attribute holding a value of one of `types`: there's none (or none with a
 * column), or its type is another; `undefined` when it fits.
 */
function misfit(
  model: ModelClass,
  attribute: string,
  types: readonly string[],
  named = attribute,
): string | undefined {
  const definition = model.attributeDefinitions.get(attribute);
  if (definition === undefined || definition.virtual === true) {
    return `no attribute ${attribute} (${listed(types)})`;
  }
  if (types.includes(definition.type)) return undefined;
  return `${named} is ${definition.type}, not ${listed(types)}`;
}

/** What's wrong with a mapped Model's key: it isn't the attribute for `id`, or can't hold an ID. */
function keyMisfit(table: ServedTable, options: BetterAuthOptions): string | undefined {
  const { model } = table;
  const id = table.attributeOf("id");
  if (model.primaryKey !== id) return `its key is ${model.primaryKey}, not ${id}`;
  return misfit(model, id, keyTypes(options), `its key, ${id},`);
}

/** Every misfit of a mapped Model for its table: its key's, then each field's, in Better Auth's order. */
function misfits(
  table: ServedTable,
  fields: BetterAuthDBSchema[string]["fields"],
  options: BetterAuthOptions,
): string[] {
  const ofFields = Object.entries(fields)
    // Better Auth adds the key to a table's fields once it has read one of its rows.
    .filter(([key]) => key !== "id")
    .map(([key, field]) =>
      misfit(table.model, table.attributeOf(fieldNameOf(key, field)), fittingTypes(field, options)),
    );
  return [keyMisfit(table, options), ...ofFields].filter((each) => each !== undefined);
}

/**
 * `tables`, each mapped Model checked when it's first served: an `InvalidModel` naming its table
 * and every field it has no attribute of a fitting type for, and a key that can't hold Better
 * Auth's IDs. A Model that fails is checked again on its next use.
 */
export function checkedOnFirstUse(
  tables: ServedTables,
  schema: BetterAuthDBSchema,
  options: BetterAuthOptions,
  models: Readonly<Record<string, ModelClass>>,
): ServedTables {
  const checked = new Set<string>();
  return (modelKey) => {
    const table = tables(modelKey);
    if (checked.has(modelKey) || !Object.hasOwn(models, modelKey)) return table;
    const found = misfits(table, schema[modelKey]!.fields, options);
    if (found.length > 0) {
      const name = table.model.name;
      throw new InvalidModel(
        `${name} can't serve Better Auth's ${modelKey} table: ${found.join("; ")}`,
      );
    }
    checked.add(modelKey);
    return table;
  };
}
