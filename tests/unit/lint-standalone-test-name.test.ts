import standaloneTestName from "../../scripts/lint/standalone-test-name.mjs";
import { ruleTester } from "../support/rule-tester.ts";

// A test's name stands alone, with nothing leaning on a sibling (CODING_STANDARDS.md, Tests; #302).
ruleTester.run("standalone-test-name", standaloneTestName, {
  valid: [
    'test("redirects HEAD", () => {});',
    // "as well as" joins two things the one test shows.
    'test("redirects HEAD as well as GET", () => {});',
    // A method named and(), and SQL's AND: not the word.
    'test("and() keeps both relations\' conditions", () => {});',
    'test("AND binds tighter than OR", () => {});',
    // "so" further into a name joins two parts of what this test shows.
    'test("caches the read, so the next one sends nothing", () => {});',
    // A word that only starts with "so", and one joined to it by a hyphen.
    'test("sorts by id", () => {});',
    'test("so-called soft deletes keep the row", () => {});',
    // An "as" further into a name, a comparison at a name's end, or an "as" opening a name that
    // doesn't end on its verb.
    'test("returns as many rows as there are", () => {});',
    'test("an ISO datetime string is refused, as a Date is", () => {});',
    'test("as a static, keeps the default scope", () => {});',
    // "them" or "their" pointing at what a describe names, or at something earlier in the name.
    'describe("Models reached only through includes", () => { test("get their association methods", () => {}); });',
    'describe("hidden attributes", () => { describe("on a base class", () => { test("leaves them out", () => {}); }); });',
    'test("a new record holding only its defaults is still inserted, with them", () => {});',
    // A describe whose name takes a value, which may be what "them" points at.
    'describe.each(["the users"])("%s", () => { test("signs them in", () => {}); });',
    'describe.each([{ who: "the users" }])("$who", () => { test("signs them in", () => {}); });',
    'describe(`${who}`, () => { test("signs them in", () => {}); });',
    // "it" and "its" point at a describe's subject.
    'describe("a record", () => { test("keeps its key", () => {}); });',
    // A string that isn't a test's name: an assertion's value, and a test.each() table.
    'expect(message).toBe("too many");',
    'test.each(["too"])("reads %s", () => {});',
  ],
  invalid: [
    {
      name: '"too" in a test name',
      code: 'test("redirects HEAD too", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: '"also"',
      code: 'test("also redirects HEAD", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: "a word capitalised at the start",
      code: 'test("Also redirects HEAD", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: '"as well"',
      code: 'test("redirects HEAD as well", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: '"so do"',
      code: 'test("so do HEAD requests", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: '"so does"',
      code: 'test("so does a HEAD request", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: 'a name that opens with "so"',
      code: 'test("so a HEAD request redirects", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: 'a name that opens with "so that"',
      code: 'test("so that HEAD redirects", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: 'a name that opens with "as" and ends with "is", naming "as" as the word',
      code: 'test("as null is", () => {});',
      errors: [{ messageId: "leans", data: { name: "as null is", word: "as" } }],
    },
    {
      name: 'a name that opens with "as" and ends with "is" and a full stop',
      code: 'test("as null is.", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: 'a name that opens with "as" and ends with "does"',
      code: 'test("as a HEAD request does", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: '"them" with nothing in its describe for it to name',
      code: 'describe("the built entry in workerd", () => { test("signs them in", () => {}); });',
      errors: [{ messageId: "leans" }],
    },
    {
      name: '"their" with nothing in its describe for it to name',
      code: 'describe("the built entry in workerd", () => { test("reads their session back", () => {}); });',
      errors: [{ messageId: "leans" }],
    },
    {
      name: '"them" in a test with no describe',
      code: 'test("signs them in", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: '"them" under nested describes with only a possessive and "this", neither a plural',
      code: 'describe("a record\'s owner", () => { describe("this entry", () => { test("finds them", () => {}); }); });',
      errors: [{ messageId: "leans" }],
    },
    {
      name: '"So" capitalised at the start',
      code: 'test("So a HEAD request redirects", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: '"they" with nothing in its describe for it to name',
      code: 'test("checks they are saved", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: '"theirs" with nothing in its describe for it to name',
      code: 'test("keeps theirs apart", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: '"them" under a describe whose only word ending in "s" ends in "ss"',
      code: 'describe("the process", () => { test("stops them", () => {}); });',
      errors: [{ messageId: "leans" }],
    },
    {
      name: '"them" in a template literal name',
      code: "test(`signs them in on ${adapter}`, () => {});",
      errors: [{ messageId: "leans" }],
    },
    {
      name: '"them" under a describe.each() describe',
      code: 'describe.each([1])("the entry", () => { test("signs them in", () => {}); });',
      errors: [{ messageId: "leans" }],
    },
    {
      name: 'a name that opens with "…", going on from the one before',
      code: 'test("…and HEAD requests", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: 'a name that opens with "...", typed as three dots',
      code: 'test("...and HEAD requests", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: 'a name that opens with "and"',
      code: 'test("and HEAD requests redirect", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: "an it() name",
      code: 'it("redirects HEAD too", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: "a test.each() name",
      code: 'test.each(["GET", "HEAD"])("redirects %s too", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: "a test.each name after a tagged table",
      code: 'test.each`method\n${"HEAD"}`("redirects $method too", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: "a describe() name",
      code: 'describe("HEAD requests too", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: "a focused test's name",
      code: 'test.only("redirects HEAD too", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: "a describe.each() name",
      code: 'describe.each(["GET", "HEAD"])("%s requests too", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: "a name given as a template literal",
      code: "test(`redirects ${method} too`, () => {});",
      errors: [{ messageId: "leans" }],
    },
    {
      name: "a skipped test's name",
      code: 'test.skip("redirects HEAD too", () => {});',
      errors: [{ messageId: "leans" }],
    },
    {
      name: "a conditional test's name",
      code: 'test.skipIf(!url)("redirects HEAD too", () => {});',
      errors: [{ messageId: "leans" }],
    },
  ],
});
