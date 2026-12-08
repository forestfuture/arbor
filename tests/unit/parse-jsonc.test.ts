import { describe, expect, test } from "vite-plus/test";
import { parseJsonc } from "../../packages/arbor/cli/project/config-file.ts";

// arbor.jsonc is JSON with comments and trailing commas, read as a person wrote it (#308).
describe("reading JSON with comments and trailing commas", () => {
  test("a string holding a comma before } or ] reads as written", () => {
    expect(parseJsonc('{ "a": "x,]", "b": "y, }", "c": ["z,\\"]"] }')).toEqual({
      a: "x,]",
      b: "y, }",
      c: ['z,"]'],
    });
  });

  test("a trailing comma before a comment is dropped", () => {
    expect(parseJsonc('{ "a": [1, /* c */ ], "b": 2, // c\n}')).toEqual({ a: [1], b: 2 });
  });

  // A comment stands between tokens as whitespace does, joining nothing (#310).
  test("a /* */ comment between two numbers is refused, as a space between them is", () => {
    expect(() => parseJsonc("[1/**/2]")).toThrow(SyntaxError);
  });

  test("a /* */ comment beside a comma or colon reads as whitespace", () => {
    expect(parseJsonc('{"a"/**/:1, "b": [1/**/,2]}')).toEqual({ a: 1, b: [1, 2] });
  });

  // A trailing comma follows an item; one with none before it is refused, as JSON.parse refuses `[,1]` (#310).
  test.each(["[,]", "{,}", "[1,,]", "[ /* c */ , ]"])(
    "%s, a comma with no item before it, is refused",
    (text) => {
      expect(() => parseJsonc(text)).toThrow(SyntaxError);
    },
  );

  // Each } or ] is read once, never by going back over the text before it.
  test("a long run of closing brackets takes no time", () => {
    const text = `[${"[1,],".repeat(100_000)}1]`;
    const started = performance.now();

    expect(parseJsonc(text)).toHaveLength(100_001);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
