import { expect, test } from "vite-plus/test";
import { Model, Relation } from "../../packages/arbor/src/index.ts";
import { actions } from "../../scripts/lint/one-model-per-test.mjs";

// The one-model-per-test lint knows every write on a record, a Relation and a Model (#494): each
// async method on them is one of its actions, or one listed here as only reading.

/** The async methods on a record, a Relation and a Model that only read, which the lint leaves alone. */
const reads = new Set([
  "average",
  "calculate",
  "count",
  "exists",
  "find",
  "findBy",
  "findByOrThrow",
  "findByTokenFor",
  "findByTokenForOrThrow",
  "findOrInitializeBy",
  "findSigned",
  "findSignedOrThrow",
  "findSoleBy",
  "first",
  "firstOrThrow",
  "generateTokenFor",
  "hasAny",
  "hasExactlyOne",
  "hasMoreThanOne",
  "ids",
  "isEmpty",
  "last",
  "lastOrThrow",
  "maximum",
  "minimum",
  "paginate",
  "pick",
  "pluck",
  "reload",
  "reloadAssociation",
  "signedId",
  "size",
  "sole",
  "sum",
  "take",
  "takeOrThrow",
  "toArray",
]);

/** The names of the async methods on `object` and the objects it inherits from. */
function asyncMethodsOf(object: object): string[] {
  const names: string[] = [];
  for (let at = object; at !== Object.prototype; at = Object.getPrototypeOf(at)) {
    for (const [name, { value }] of Object.entries(Object.getOwnPropertyDescriptors(at))) {
      if (typeof value === "function" && value.constructor.name === "AsyncFunction") {
        names.push(name);
      }
    }
  }
  return names;
}

/** The names of the async methods on each of `objects`, inherited ones included. */
function asyncMethods(objects: object[]): Set<string> {
  return new Set(objects.flatMap(asyncMethodsOf));
}

/** The async methods on `objects` in neither `known` nor `reads`: writes the lint misses. */
function unlistedWrites(objects: object[], known: ReadonlySet<string>): string[] {
  return [...asyncMethods(objects)].filter((name) => !known.has(name) && !reads.has(name)).sort();
}

/**
 * The objects whose async methods the lint must know: a record's prototype, a Relation's, and a
 * Model's class, whose statics include writes.
 */
const checked = [Model.prototype, Relation.prototype, Model];

test("every async write on a record, a Relation or a Model is one of the lint's actions", () => {
  expect(unlistedWrites(checked, actions)).toEqual([]);
});

test("a write taken out of the actions is named", () => {
  const withoutTouch = new Set([...actions].filter((name) => name !== "touch"));
  expect(unlistedWrites(checked, withoutTouch)).toEqual(["touch"]);
});

test("a new async write on a Relation is named until it's an action", () => {
  class ArchivingRelation extends Relation<Model> {
    async archiveAll(): Promise<number> {
      return await this.deleteAll();
    }
  }
  expect(unlistedWrites([ArchivingRelation.prototype], actions)).toEqual(["archiveAll"]);
  expect(
    unlistedWrites([ArchivingRelation.prototype], new Set([...actions, "archiveAll"])),
  ).toEqual([]);
});

test("every method listed as a read is an async method on a record, a Relation or a Model", () => {
  const methods = asyncMethods(checked);
  expect([...reads].filter((name) => !methods.has(name))).toEqual([]);
});
