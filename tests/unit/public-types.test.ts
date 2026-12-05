import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vite-plus/test";
import { unexportedTypes } from "../../scripts/public-types.mjs";

// scripts/public-types.mjs: the types a published signature names that no entry exports (#455).
const fixture = (name: string) =>
  fileURLToPath(new URL(`./fixtures/public-types/${name}/`, import.meta.url));

describe("unexportedTypes", () => {
  test("reports a parameter's type that no entry exports, with the declaration naming it", () => {
    expect(unexportedTypes(fixture("unexported"), ["index"])).toEqual([
      { type: "HasManyOptions", usedBy: ["hasMany"], file: "index.d.mts" },
    ]);
  });

  test("passes a parameter's type that an entry exports (guard)", () => {
    expect(unexportedTypes(fixture("exported"), ["index"])).toEqual([]);
  });

  test("reports a type a readonly array names, but not one under keyof", () => {
    expect(unexportedTypes(fixture("readonly"), ["index"])).toEqual([
      { type: "Join", usedBy: ["select"], file: "index.d.mts" },
    ]);
  });

  test("reports a function type's return type and an index signature's value type", () => {
    expect(unexportedTypes(fixture("function-types"), ["index"])).toEqual([
      { type: "Methods", usedBy: ["Collection"], file: "index.d.mts" },
      { type: "Row", usedBy: ["Rows"], file: "index.d.mts" },
    ]);
  });

  test("passes a type tagged @unnamed, and still reports one whose doc comment has no tag", () => {
    expect(unexportedTypes(fixture("unnamed"), ["index"])).toEqual([
      { type: "HasManyOptions", usedBy: ["hasMany"], file: "index.d.mts" },
    ]);
  });

  test("follows an entry's re-exports into a chunk, by the chunk's own names", () => {
    expect(unexportedTypes(fixture("chunks"), ["index"])).toEqual([
      { type: "Init", usedBy: ["hasMany"], file: "chunk-abc.d.mts" },
    ]);
  });
});
