// Checks a Model's declaration the first time it's used, then seals its declarations.
// It checks the table, the primary key, the attribute names, the spec keys, hidden attributes, message names, the default locale, the locale files, validated associations, normalized attributes, validation contexts, and page sizes.
import { methodsOffFixes } from "./enum-switch.ts";
import { readonlyProblem } from "./readonly-records.ts";
import { ancestors, staticBelow } from "./ancestors.ts";
import { associationsOf, declarationIn, probeOf } from "./association-fields.ts";
import { attributesNamedInMessages, rejectUnknownLocale } from "./error-messages.ts";
import { hasNoAttributes, rejectBadLocaleFiles } from "./locale-file-checks.ts";
import { declared, seal } from "./declarations.ts";
import { refuseEncryptedKey, refuseIgnoredEncryption } from "./encryption-refusals.ts";
import { InvalidModel } from "./errors.ts";
import { Model, type ModelClass } from "./model.ts";
import { isComposite, keyNames } from "./primary-key.ts";
import { enumNameProblem } from "./enum-methods.ts";
import { isReservedScopeName } from "./scoped-relation.ts";
import { specProblem } from "./spec-keys.ts";
import { isGenerated, settleGenerated } from "./generated-model.ts";
import { checkValidatedNames } from "./validations.ts";
import { checkNormalizedName } from "./normalization.ts";
import { rejectUnlistedContexts } from "./listed-contexts.ts";
import { rejectAbstract, requireModelName, requireTableName } from "./table-names.ts";

// Module-level, but not request state (ADR-0003): it only remembers which Model
// classes have passed verifyModel(). Concurrent requests at worst verify twice.
const verified = new WeakSet<object>();

/** Checks a Model's declaration the first time it's used; throws `InvalidModel`. */
export function verifyModel(model: ModelClass): void {
  if (verified.has(model)) return;
  requireModelName(model);
  settleGenerated(model);
  if (!isGenerated(model)) rejectAbstract(model);
  requireTableName(model);
  requirePrimaryKeyAttribute(model);
  rejectReservedAttributeNames(model);
  rejectBadSpecs(model);
  refuseIgnoredEncryption(model);
  rejectEnumNameClashes(model);
  for (const validation of declared(model, "validations")) checkValidatedNames(model, validation);
  for (const { attribute } of declared(model, "normalizations")) {
    checkNormalizedName(model, attribute);
  }
  rejectUnknownAssociated(model);
  rejectUnlistedContexts(model);
  rejectUnknownHiddenAttributes(model);
  rejectUnknownMessageNames(model);
  rejectUnknownLocale(model);
  rejectBadLocaleFiles(model, namesInMessages(model));
  rejectShadowingFields(model);
  rejectBadPageSizes(model);
  // The classes it inherits declarations from too (an app's Base), so none can change later.
  for (const each of ancestors(model)) {
    if (each === Model) break;
    seal(each);
  }
  verified.add(model);
}

/** Each name given to `validatesAssociated` must be one of the Model's associations (#343). */
function rejectUnknownAssociated(model: ModelClass): void {
  const associations = associationsOf(model);
  for (const { attribute, associated } of declared(model, "validations")) {
    if (associated && !associations.has(attribute)) {
      throw new InvalidModel(
        `${model.name} validates the associated "${attribute}", which isn't one of its associations`,
      );
    }
  }
}

/** Each attribute `primaryKey` names must be declared, and a composite key (#650) names two or more, each once. */
function requirePrimaryKeyAttribute(model: ModelClass): void {
  const names = keyNames(model);
  if (isComposite(model) && (names.length < 2 || new Set(names).size < names.length)) {
    throw new InvalidModel(
      `${model.name}'s primaryKey [${names.join(", ")}] must list two or more attributes, each once; ` +
        "give a key of one attribute as its name",
    );
  }
  for (const name of names) {
    if (!model.attributeDefinitions.has(name)) {
      throw new InvalidModel(
        `${model.name}'s primaryKey "${name}" isn't a declared attribute; ` +
          "declare it in Model.define({...}) or set `static primaryKey`",
      );
    }
    refuseEncryptedKey(model, name, `${model.name}'s primaryKey "${name}"`);
  }
}

function rejectReservedAttributeNames(model: ModelClass): void {
  for (const name of model.attributeDefinitions.keys()) {
    if (name in Model.prototype) {
      throw new InvalidModel(
        `${model.name} declares an attribute "${name}", which is the name of a record method or property; ` +
          "rename the attribute and map it with { column }",
      );
    }
  }
}

/**
 * A spec key its type can't have, one given with a key it conflicts with, or a storage that isn't
 * an epoch unit: the rules are in `src/spec-keys.ts`.
 */
function rejectBadSpecs(model: ModelClass): void {
  for (const [name, definition] of model.attributeDefinitions) {
    // Checked by the type it was declared with: a custom type's, not the one it's stored as.
    // A virtual attribute's column is "" unless one was given (#356).
    const column = definition.column === "" ? undefined : definition.column;
    const declared = { ...definition, column, type: definition.customType ?? definition.type };
    const where = `${model.name}.${name}`;
    const problem =
      specProblem(where, declared) ?? readonlyProblem(where, name, definition.readonly);
    if (problem !== undefined) throw new InvalidModel(problem);
  }
}

/** An enum whose methods' names clash with each other's or with names already taken (#340). */
function rejectEnumNameClashes(model: ModelClass): void {
  const taken = {
    isRecordName: (name: string) => name in Model.prototype,
    isReservedStatic: isReservedScopeName,
    staticOf: (name: string) => staticBelow(model, Model, name),
  };
  const problem = enumNameProblem(model, taken, methodsOffFixes(model));
  if (problem !== undefined) throw new InvalidModel(problem);
}

/** `perPage` and `maxPerPage` are page sizes: whole numbers from 1, so the cap always holds. */
function rejectBadPageSizes(model: ModelClass): void {
  for (const name of ["perPage", "maxPerPage"] as const) {
    const size = model[name];
    if (!Number.isSafeInteger(size) || size < 1) {
      throw new InvalidModel(
        `${model.name}'s ${name} is ${String(size)}; set it to a whole number from 1`,
      );
    }
  }
}

/**
 * A name in `hiddenAttributes` must be an attribute, so a typo doesn't leave one in the JSON.
 * Names listed by a class without attributes (the app's base class) are the exception: they
 * apply to the Models that have them (#101).
 */
function rejectUnknownHiddenAttributes(model: ModelClass): void {
  const inherited = namesListedByAttributelessAncestors(model);
  for (const name of model.hiddenAttributes) {
    if (!inherited.has(name) && !model.attributeDefinitions.has(name)) {
      throw new InvalidModel(
        `${model.name} hides "${name}" from toJSON, but has no such attribute; ` +
          "hiddenAttributes names attributes exactly",
      );
    }
  }
}

/** The `hiddenAttributes` of the classes above `model` that have no attributes of their own. */
function namesListedByAttributelessAncestors(model: ModelClass): Set<string> {
  const names = new Set<string>();
  for (const each of ancestors(model).slice(1) as Partial<ModelClass>[]) {
    if (Object.hasOwn(each, "hiddenAttributes") && hasNoAttributes(each)) {
      each.hiddenAttributes?.forEach((name) => names.add(name));
    }
  }
  return names;
}

/**
 * A Model's messages and attribute names must be for its attributes, its associations or
 * `"base"`, so a typo isn't left unused. Those of a class without attributes (the app's base
 * class) are the exception: they apply to the Models that have them (#88).
 */
function rejectUnknownMessageNames(model: ModelClass): void {
  const known = namesInMessages(model);
  for (const { from, declaration, names } of attributesNamedInMessages(model)) {
    const unknown = names.find((name) => !known.has(name));
    if (unknown === undefined || hasNoAttributes(from)) continue;
    const where =
      declaration === "errorMessages"
        ? "errorMessages has messages for"
        : "humanAttributeNames names";
    throw new InvalidModel(
      `${from.name}'s ${where} "${unknown}", which isn't one of its ` +
        "attributes or associations; name them exactly",
    );
  }
}

/** The names a Model's messages and attribute names can give: its attributes, its associations and `"base"`. */
function namesInMessages(model: ModelClass): Set<string> {
  const associations = associationsOf(model).keys();
  const attributes = [...model.attributeDefinitions.keys(), ...model.attributeAliases.keys()];
  return new Set(["base", ...attributes, ...associations]);
}

function rejectShadowingFields(model: ModelClass): void {
  const probe = probeOf(model) as unknown as Record<string, unknown>;
  for (const name of model.attributeDefinitions.keys()) {
    // An association field with an attribute's name is reported when associations are checked.
    if (Object.hasOwn(probe, name) && declarationIn(probe[name]) === undefined) {
      throw new InvalidModel(
        `${model.name} declares a class field "${name}" that hides the attribute's accessor; ` +
          "remove it (attributes are declared in Model.define({...}))",
      );
    }
  }
}
