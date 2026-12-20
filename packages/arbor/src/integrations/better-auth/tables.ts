// Better Auth's tables as Arbor Models (#747, #748): the app's Model mapped to a table, or one built at runtime on the mapped Models' base, named by Arbor's conventions, and the binding that base names (#749); the attribute that holds each of Better Auth's fields, and the attribute types that fit it; and refusing a `models` key Better Auth doesn't have.
import { Model, type AttributeType, type EpochStorage } from "@forestfuture/arbor";
import type { BetterAuthOptions } from "better-auth";
import type { BetterAuthDBSchema, DBFieldAttribute } from "better-auth/db";

/**
 * A Model class, as the adapter queries and builds it.
 * @unnamed
 */
export type ModelClass = typeof Model;

/** One of Better Auth's tables, as the adapter serves it. */
export interface ServedTable {
  /** Better Auth's key for it: `user`, a plugin's `twoFactor`. */
  readonly modelKey: string;
  readonly model: ModelClass;
  /** Whether `model` is the app's own, from `models`, rather than built at runtime. */
  readonly isMapped: boolean;
  /** Better Auth's fields for it, by their key. */
  readonly fields: BetterAuthDBSchema[string]["fields"];
  /** The attribute holding a field, by the name Better Auth gives the adapter: its `fieldName`. */
  attributeOf(field: string): string;
  /** The name Better Auth reads a value by, for the attribute holding it. */
  fieldOf(attribute: string): string;
}

/** Better Auth's tables by their model key, each served when it's first asked for. */
export type ServedTables = (modelKey: string) => ServedTable;

/** The names a record answers to besides its attributes, which an attribute's accessor would hide. */
const recordMembers: ReadonlySet<string> = (() => {
  const names = new Set<string>();
  for (
    let proto = Model.prototype;
    proto !== Object.prototype;
    proto = Object.getPrototypeOf(proto)
  ) {
    for (const name of Object.getOwnPropertyNames(proto)) names.add(name);
  }
  return names;
})();

/** Whether a field holds another table's key: a reference to its `id`. */
export function isKeyReference(field: DBFieldAttribute): boolean {
  return field.references?.field === "id";
}

/**
 * The attribute types that hold a key: an integer the database counts under `"serial"`, text or a
 * UUID under `"uuid"`, and text otherwise, since Better Auth's own keys aren't UUIDs.
 */
export function keyTypes(options: BetterAuthOptions): readonly AttributeType[] {
  if (isSerial(options)) return ["integer"];
  return options.advanced?.database?.generateId === "uuid" ? ["string", "uuid"] : ["string"];
}

/**
 * The attribute types that hold a field's values, a runtime Model's first: arrays and JSON as
 * `json`, a fixed list of strings as `string`, and a reference to a key as the key's.
 */
export function fittingTypes(
  field: DBFieldAttribute,
  options: BetterAuthOptions,
): readonly AttributeType[] {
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

/** The type of a runtime Model's attribute for a field: the first that holds its values. */
export function attributeType(field: DBFieldAttribute, options: BetterAuthOptions): AttributeType {
  return fittingTypes(field, options)[0]!;
}

/** Whether Better Auth's options make every key an integer the database counts. */
export function isSerial(options: BetterAuthOptions): boolean {
  return options.advanced?.database?.generateId === "serial";
}

/** A field's name as Better Auth gives it to the adapter: its rename, or its key. */
export function fieldNameOf(key: string, field: DBFieldAttribute): string {
  return field.fieldName ?? key;
}

/** The column Arbor names for an attribute, as a throwaway Model with it names it. */
export function arborColumnOf(attribute: string): string {
  return Model.define({ [attribute]: "string" }).attributeDefinitions.get(attribute)!.column;
}

/**
 * The attribute holding a field: its name, or for a name a record answers to (`save`), another
 * over the column that name would have.
 */
function attributeSpec(
  name: string,
  field: DBFieldAttribute,
  options: BetterAuthOptions,
  datetimeStorage: EpochStorage | undefined,
): [string, Record<string, unknown>] {
  const type = attributeType(field, options);
  const storage = type === "datetime" &&
    datetimeStorage !== undefined && { storage: datetimeStorage };
  const spec = { type, null: true, ...storage };
  if (!recordMembers.has(name)) return [name, spec];
  return [`${name}Field`, { ...spec, column: arborColumnOf(name) }];
}

/** A model key as a class name, which Arbor names the table from: `twoFactor` → `TwoFactor`. */
function className(modelKey: string): string {
  return modelKey.charAt(0).toUpperCase() + modelKey.slice(1);
}

/** The class runtime Models extend, and how they keep a datetime: ISO text, or a Unix time. */
interface RuntimeBase {
  model: ModelClass;
  datetimeStorage: EpochStorage | undefined;
}

/**
 * A Model for one of Better Auth's tables, on `base`, with no validations or callbacks of its own: a text
 * key made by `generateId` (an integer the database counts under `"serial"`), and an attribute
 * for each field, a datetime kept as `base` keeps one. Its table is Better Auth's `modelName` where the app renamed it, else Arbor's
 * name for the model key (`two_factors`).
 */
function runtimeModel(
  modelKey: string,
  table: BetterAuthDBSchema[string],
  options: BetterAuthOptions,
  base: RuntimeBase,
): { model: ModelClass; attributes: Map<string, string> } {
  const attributes = new Map<string, string>([["id", "id"]]);
  const specs = new Map<string, unknown>([
    [
      "id",
      isSerial(options) ? { type: "integer" } : { type: "string", null: false, generateId: true },
    ],
  ]);
  for (const [key, field] of Object.entries(table.fields)) {
    const name = fieldNameOf(key, field);
    const [attribute, spec] = attributeSpec(name, field, options, base.datetimeStorage);
    attributes.set(name, attribute);
    specs.set(attribute, spec);
  }
  const Defined = base.model.define(Object.fromEntries(specs) as never) as unknown as ModelClass;
  const named = className(modelKey);
  const renamed = table.modelName !== modelKey ? table.modelName : undefined;
  const model = class extends Defined {
    static override modelName = named;
  } as ModelClass;
  if (renamed !== undefined) model.table = renamed;
  return { model, attributes };
}

/** A table's fields and the attributes holding them, each found from the other. */
function namesOf(
  attributes: ReadonlyMap<string, string>,
): Pick<ServedTable, "attributeOf" | "fieldOf"> {
  const fields = new Map([...attributes].map(([field, attribute]) => [attribute, field]));
  return {
    attributeOf: (field) => attributes.get(field) ?? field,
    fieldOf: (attribute) => fields.get(attribute) ?? attribute,
  };
}

/**
 * A key of `models` that isn't one of Better Auth's model keys, refused: a typo such as `users`,
 * or a plugin's key with the plugin off.
 */
function rejectUnknownKeys(
  schema: BetterAuthDBSchema,
  models: Readonly<Record<string, ModelClass>>,
): void {
  const unknown = Object.keys(models).filter((key) => !Object.hasOwn(schema, key));
  if (unknown.length === 0) return;
  throw new TypeError(
    `arborAdapter's models: Better Auth has no model key ${unknown.join(", ")}. ` +
      `Its keys are ${Object.keys(schema).join(", ")}.`,
  );
}

/** The class holding the generated schema a Model is built on, if it's built on one. */
function schemaHolder(model: ModelClass): ModelClass | undefined {
  for (let each = model; each !== Model; each = Object.getPrototypeOf(each) as ModelClass) {
    if (Object.hasOwn(each, "schema")) return each;
  }
  return undefined;
}

/**
 * The class a runtime Model extends: the one holding the generated schema every mapped Model is
 * built on, so it shares their database and their base's callbacks and `generateId`; else `Model`.
 */
function runtimeBase(models: Readonly<Record<string, ModelClass>>): ModelClass {
  const holders = new Set(Object.values(models).map(schemaHolder));
  const [holder] = holders;
  return holders.size === 1 && holder !== undefined ? holder : Model;
}

/**
 * The Binding of the database the mapped Models are built on, which the base class holding their
 * generated schema names; none when they don't share one.
 */
export function bindingOf(models: Readonly<Record<string, ModelClass>>): string | undefined {
  return runtimeBase(models).schema?.adapter.binding;
}

/**
 * How the runtime Models keep a datetime (#915): as `arborAdapter`'s `datetimeStorage` says,
 * or else as the generated schema the mapped Models are built on says; ISO text without either.
 */
export function datetimeStorageOf(
  models: Readonly<Record<string, ModelClass>>,
  given: EpochStorage | undefined,
): EpochStorage | undefined {
  return given ?? runtimeBase(models).schema?.datetimeStorage;
}

/**
 * Better Auth's tables, each served by the Model `models` maps to its key, or by a Model built
 * at runtime from its schema. Built again for each set of options Better Auth calls the adapter
 * with, so a Model follows the options' tables and fields.
 */
export function servedTables(
  schema: BetterAuthDBSchema,
  options: BetterAuthOptions,
  models: Readonly<Record<string, ModelClass>>,
  datetimeStorage?: EpochStorage,
): ServedTables {
  rejectUnknownKeys(schema, models);
  const base = {
    model: runtimeBase(models),
    datetimeStorage: datetimeStorageOf(models, datetimeStorage),
  };
  const tables = new Map<string, ServedTable>();
  return (modelKey) => {
    let table = tables.get(modelKey);
    if (table === undefined) {
      const mapped = Object.hasOwn(models, modelKey) ? models[modelKey] : undefined;
      const { fields } = schema[modelKey]!;
      const { model, attributes } = runtimeModel(modelKey, schema[modelKey]!, options, base);
      const isMapped = mapped !== undefined;
      table = { modelKey, model: mapped ?? model, isMapped, fields, ...namesOf(attributes) };
      tables.set(modelKey, table);
    }
    return table;
  };
}
