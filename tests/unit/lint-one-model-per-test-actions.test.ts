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

/** The names of the async methods on `prototype` and the prototypes it inherits from. */
function asyncMethodsOf(prototype: object): string[] {
  const names: string[] = [];
  for (let at = prototype; at !== Object.prototype; at = Object.getPrototypeOf(at)) {
    for (const [name, { value }] of Object.entries(Object.getOwnPropertyDescriptors(at))) {
      if (typeof value === "function" && value.constructor.name === "AsyncFunction") {
        names.push(name);
      }
    }
  }
  return names;
}

/** The names of the async methods on each of `prototypes`, inherited ones included. */
function asyncMethods(prototypes: object[]): Set<string> {
  return new Set(prototypes.flatMap(asyncMethodsOf));
}

/** The async methods on `prototypes` in neither `known` nor `reads`: writes the lint misses. */
function unlistedWrites(prototypes: object[], known: ReadonlySet<string>): string[] {
  return [...asyncMethods(prototypes)]
    .filter((name) => !known.has(name) && !reads.has(name))
    .sort();
}

/** A record's prototype, a Relation's, and a Model's class, whose statics include writes. */
const prototypes = [Model.prototype, Relation.prototype, Model];

test("every async write on a record, a Relation or a Model is one of the lint's actions", () => {
  expect(unlistedWrites(prototypes, actions)).toEqual([]);
});

test("a write taken out of the actions is named", () => {
  const withoutTouch = new Set([...actions].filter((name) => name !== "touch"));
  expect(unlistedWrites(prototypes, withoutTouch)).toEqual(["touch"]);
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
  const methods = asyncMethods(prototypes);
  expect([...reads].filter((name) => !methods.has(name))).toEqual([]);
});
