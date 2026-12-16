# Linting a comparison later in a test's name

`arbor/standalone-test-name` fails a test name that leans on the test before it. One kind it catches is a name made only of a comparison, one that opens with "as" and ends on "is" or "does":

```ts
test("as null is", () => {}); // fails: what is null shown to do?
```

It does not fail a comparison that comes later in the name, after what the test shows:

```ts
test("an aroundSave that doesn't call next() stops the save, as abort() does", () => {}); // passes
test("a text column is TEXT, as a string is (#679)", () => {}); // passes too
```

The second name leans on its sibling, since a reader can't tell what "a string" is shown to be without the test before. Review caught it and renamed it by hand. The rule doesn't catch it, and isn't going to.

## Why this is out of scope

**Lint can't tell the two apart.** The two names above have the same shape. In the first, the comparison names something the reader already knows (`abort()` stops a save), so the name stands alone. In the second, "a string" points at a sibling test. Whether the comparison's subject comes from a sibling depends on what the reader knows, and a pattern can't see that. The rule flags the cases it can tell, as `CODING_STANDARDS.md` › Tests says, and leaves the rest to review.

**Most such names are fine.** When the rule was widened in #444 (PR #763), about 70 names in the repo ended in a comparison, and the decision was to let them pass. Catching ", as X is" anywhere in a name would fail dozens of names that read well on their own, such as "a Model's own replaces the inherited one, as any static does". Each would need a rename or an opt-out with a reason, and that noise would teach contributors to write opt-outs without reading them.

**The rule's tests hold the decision.** `tests/unit/lint-standalone-test-name.test.ts` lists "an ISO datetime string is refused, as a Date is" among the names that must pass. Changing that means reopening the #444 trade-off, not adding a pattern.

## Prior requests

- #812: "Catch mid-name "as X is" in test names"
