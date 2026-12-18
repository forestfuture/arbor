// The conventions in docs/agents/docs-voice.md that a tool can check, in the guide and the READMEs.

import { describe, expect, test } from "vite-plus/test";
import { guidePages, readmes } from "../support/guide-pages.ts";

const pages = guidePages();

/** A list's item: a code span, or one word after an optional article or possessive. */
const listItem = String.raw`(?:\`[^\`]*\`|(?:(?:a|an|the|its|their|your) )?[\w’'-]+)`;

/**
 * A list of three or more items whose last is joined by "and" or "or" without a comma before it.
 * A list of words starts at a line's start or after punctuation, so a clause before a comma
 * (“In a Model, `a` and `b`”) isn't one of its items. A code span can start one anywhere.
 */
const listWithoutComma = new RegExp(
  String.raw`(?:(?=\`)|(?<![\w’'\`-] )\b)${listItem}(?:, ${listItem})+ (?:and|or) ${listItem}`,
  "g",
);

/** How every comparison box opens: Blume's info callout, with the Ruby icon beside its title. */
const railsBox = /^<Callout type="info" title="(Compared with|Beyond) Rails" icon="\/ruby\.svg">$/;

/**
 * A page's prose: without front matter, fenced code, links' targets, HTML and JSX, a component's
 * props across lines included (`<TypeTable type={{ … }} />`). Inline code is dropped, or kept
 * whole with `keepCode`, the link and HTML strips never reaching inside it.
 */
function prose(text: string, keepCode = false): string[] {
  const lines: string[] = [];
  let fenced = false;
  const body = text.replace(/^---\n[\s\S]*?\n---\n/, "").replace(/^<[A-Z]\w*\n[\s\S]*?\/>$/gm, "");
  for (const line of body.split("\n")) {
    if (line.trimStart().startsWith("```")) fenced = !fenced;
    else if (!fenced) {
      lines.push(
        line.replace(/`[^`]*`|\]\([^)]*\)|<[^>]*>/g, (found) => {
          if (found.startsWith("`")) return keepCode ? found : "";
          return found.startsWith("]") ? "]" : "";
        }),
      );
    }
  }
  return lines;
}

/** The lists in a line of prose that leave out the Oxford comma. */
function missingOxfordCommas(line: string): string[] {
  const plain = line.replace(/[*[\]]/g, "");
  return [...plain.matchAll(listWithoutComma)].map(([list]) => list);
}

/**
 * A colon and what follows it, to the end of its sentence or the next colon, or a code span, read
 * whole so a colon or a full stop inside it counts for nothing.
 */
const colonClauses = /`[^`]*`|: +((?:`[^`]*`|[^`.!?:])+)/g;

/** Verbs that open an instruction, as in “…throws too: use `start` instead.” */
const imperatives = new Set(
  "use add run remove reload stop write see call pass give set declare build put start".split(" "),
);

/** A list item's bold label, and the colon after it: “- **Names**: ” or “- **Rows** (#1): ”. */
const boldLabel = /^\s*(?:[-*]|\d+\.) \*\*[^*]+\*\*(?: \([^)]*\))?: /;

/**
 * The clauses in a line of prose that a colon chains to the sentence before them. A table row's
 * cells are notes, not sentences, and a list item's label isn't part of its sentence.
 */
function colonChains(line: string): string[] {
  if (line.trimStart().startsWith("|")) return [];
  return [...line.replace(boldLabel, "").matchAll(colonClauses)]
    .map(([, clause]) => clause?.trim() ?? "")
    .filter((clause) => clause !== "" && isClause(clause));
}

/**
 * Pronouns that open a clause as its subject, as in “…still print: they keep values out…”, alone
 * or in a contraction, such as “it’s” or “there’s”.
 */
const pronouns = new Set("it they you this that there".split(" "));

/** Words that open a noun phrase, which a clause can have as its subject; “`” is a code span. */
const subjects = new Set("a an the each every one only no its their those `".split(" "));

/** Verbs that make a noun phrase a clause, as in “…the other way: the rule runs in…” */
const verbs = new Set(
  [
    "is are isn’t aren’t does doesn’t can can’t cannot has hasn’t keeps holds returns",
    "runs throws writes becomes gets fails counts resolves matches reads ignores checks commits",
  ]
    .join(" ")
    .split(" "),
);

/**
 * Whether the text after a colon is a sentence of its own, rather than a list or a name: an
 * instruction, a pronoun's clause, or a noun phrase with a verb before the first comma. A list's
 * items can hold verbs of their own, after that comma.
 */
function isClause(text: string): boolean {
  const [first = ""] = words(text);
  if (imperatives.has(first) || pronouns.has(first.split("’")[0] ?? "")) return true;
  const subject = /^(?:`[^`]*`|[^`,])*/.exec(text)?.[0] ?? "";
  return subjects.has(first) && words(subject).some((word) => verbs.has(word));
}

/** A text's words, in lowercase, with each code span as a single “`”. */
function words(text: string): string[] {
  return [...text.matchAll(/`[^`]*`|[\p{L}’'-]+/gu)].map(([word]) =>
    word.startsWith("`") ? "`" : word.toLowerCase(),
  );
}

/** A page's prose, with its front matter's description, which is shown as prose too. */
function proseWithDescription(text: string): string[] {
  const frontMatter = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? "";
  const description = /^description: (.*)$/m.exec(frontMatter)?.[1];
  return [...(description === undefined ? [] : [description]), ...prose(text, true)];
}

describe("the guide's pages", () => {
  test("show comparison boxes as info callouts with the Ruby icon", () => {
    const boxes = pages.flatMap(({ name, text }) =>
      text
        .split("\n")
        .filter((line) => /(Compared with|Beyond) Rails["\]]/.test(line))
        .map((line) => ({ name, line })),
    );
    const other = boxes.filter(({ line }) => !railsBox.test(line));

    expect(boxes.length).toBeGreaterThan(20);
    expect(other.map(({ name, line }) => `${name}: ${line}`)).toEqual([]);
  });

  test("never escape a brace, which agents would read in the page's Markdown", () => {
    const escaped = pages.flatMap(({ name, text }) =>
      prose(text)
        .filter((line) => line.includes("\\{"))
        .map((line) => `${name}: ${line.trim()}`),
    );

    expect(escaped).toEqual([]);
  });

  test("include examples as partials, so agents never get a Twoslash fence's hidden files", () => {
    const hidden = pages.flatMap(({ name, text }) =>
      [...text.matchAll(/twoslash\.ts|@filename/g)].map(([match]) => `${name}: ${match}`),
    );

    expect(hidden).toEqual([]);
  });

  test("use smart quotes and apostrophes in prose", () => {
    const straight = pages.flatMap(({ name, text }) =>
      prose(text)
        .filter((line) => /["']/.test(line))
        .map((line) => `${name}: ${line.trim()}`),
    );

    expect(straight).toEqual([]);
  });
});

/**
 * Lists the check reads wrongly, by page and match: a noun and a phrase describing it, or a
 * clause before the comma, rather than a list.
 */
const notLists = new Set([
  "(basics)/associations.mdx: `deleteAll`, alone or in", // the writes, alone or in `db.batch`
  "(basics)/persistence.mdx: record, persisted or not", // a record, whether persisted or not
  "(background)/query-databases.md: `onQuery`, app-wide or per", // `onQuery`, either app-wide or per request
  "(how-to)/console.mdx: `y`, cancels and opens", // “Anything else, including `y`,” is the subject
  "(how-to)/generators.mdx: `--id integer`, a record and the records", // “With `--id integer`,” opens the sentence
  "README.md: `select`, `distinct`, `pluck`, `pick`, `ids`, `sole`, `count` and the other", // “`count` and the other calculations” is one item
  "README.md: `having`, `size`, `exists`, `hasMoreThanOne`, named and default", // “named and default scopes” is one item
]);

/**
 * Colons the colon-chain check reads wrongly, by page and the start of what follows: a list, or a
 * noun phrase holding a verb of its own, rather than a clause.
 */
const notChains: { page: string; excerpt: string; reason: string }[] = [
  {
    page: "(background)/schema.md",
    excerpt: "the column’s declared type first",
    reason: "a list of the two things the convention reads, in order",
  },
  {
    page: "(basics)/attribute-types.mdx",
    excerpt: "a value JSON can’t write",
    reason: "a list item naming what a `json` attribute refuses",
  },
];

describe("the guide's pages and the READMEs", () => {
  test("use the Oxford comma in lists of three or more", () => {
    const missing = [...pages, ...readmes()].flatMap(({ name, text }) =>
      proseWithDescription(text)
        .flatMap(missingOxfordCommas)
        .map((list) => `${name}: ${list}`)
        .filter((found) => !notLists.has(found)),
    );

    expect(missing).toEqual([]);
  });

  test("never chain sentences with a colon", () => {
    const chained = [...pages, ...readmes()].flatMap(({ name, text }) =>
      proseWithDescription(text)
        .flatMap(colonChains)
        .filter((clause) =>
          notChains.every(({ page, excerpt }) => page !== name || !clause.startsWith(excerpt)),
        )
        .map((clause) => `${name}: ${clause}`),
    );

    expect(chained).toEqual([]);
  });
});

describe("the Oxford comma check", () => {
  test("flags a list of three or more without a comma before its last item", () => {
    expect(missingOxfordCommas("Use `rewhere`, `unscope` and `only` instead.")).toEqual([
      "`rewhere`, `unscope` and `only`",
    ]);
    expect(missingOxfordCommas("Use `rewhere`, `unscope`, and `only` instead.")).toEqual([]);
  });

  test("counts words as items when the list starts a line or follows punctuation", () => {
    expect(missingOxfordCommas("Red, green and blue.")).toEqual(["Red, green and blue"]);
    expect(missingOxfordCommas("Choose: red, green and blue.")).toEqual(["red, green and blue"]);
    expect(missingOxfordCommas("Red, green, and blue.")).toEqual([]);
    expect(missingOxfordCommas("In a Model, red and blue mix.")).toEqual([]);
  });

  test("reads a code span whole, even one holding what looks like HTML", () => {
    const [line] = prose("Set `a<b`, `c` and `d`<br>", true);

    expect(missingOxfordCommas(line ?? "")).toEqual(["`a<b`, `c` and `d`"]);
  });
});

describe("the colon-chain check", () => {
  test("flags an instruction after a colon", () => {
    expect(colonChains("An `offset()` throws too: use `start` instead.")).toEqual([
      "use `start` instead",
    ]);
    expect(colonChains("There’s no `second` or `third`: use `offset(1).first()`.")).toEqual([
      "use `offset(1).first()`",
    ]);
    expect(colonChains("Choose a color: red, green, or blue.")).toEqual([]);
    expect(colonChains("It needs one thing first: a key: use `set` for it.")).toEqual([
      "use `set` for it",
    ]);
  });

  test("flags a clause after a colon whose subject is a pronoun", () => {
    expect(
      colonChains("Hidden attributes still print: they keep values out of `toJSON()`."),
    ).toEqual(["they keep values out of `toJSON()`"]);
    expect(colonChains("It ignores the column: it’s never typed, read, or written.")).toEqual([
      "it’s never typed, read, or written",
    ]);
    expect(colonChains("Two names stay reserved: `id` and `type`.")).toEqual([]);
    expect(colonChains("No rows match: there’s nothing to delete.")).toEqual([
      "there’s nothing to delete",
    ]);
    expect(colonChains("Pick any name: you’re free to change it later.")).toEqual([
      "you’re free to change it later",
    ]);
  });

  test("flags a clause after a colon with a subject and a verb before its first comma", () => {
    expect(
      colonChains("`exceptOn` works the other way: the rule runs in every context but those."),
    ).toEqual(["the rule runs in every context but those"]);
    expect(colonChains("It can be stored as the next number: `0.91` becomes `0.92`.")).toEqual([
      "`0.91` becomes `0.92`",
    ]);
    expect(colonChains("Each needs a key: a value, a name, or a code that is unique.")).toEqual([]);
    expect(colonChains("It reads the type: an `integer` column, and so on.")).toEqual([]);
    expect(colonChains("It throws: `a: the value is text, not a number`.")).toEqual([]);
    expect(colonChains("A missing row isn’t an error: `findBy` resolves to `null`.")).toEqual([
      "`findBy` resolves to `null`",
    ]);
    expect(colonChains("Old keys are harmless: a Model without them ignores them.")).toEqual([
      "a Model without them ignores them",
    ]);
    expect(colonChains("Saving is skipped: the row hasn’t changed.")).toEqual([
      "the row hasn’t changed",
    ]);
    expect(colonChains("Keep it short: a name cannot hold a space.")).toEqual([
      "a name cannot hold a space",
    ]);
  });

  test("flags the chains reviews caught by hand, as they were written", () => {
    const caught = [
      "`exceptOn` works the other way: the rule runs in every context except the ones it names.",
      "An `offset()` throws too: use `start` instead.",
      "There’s no `second` or `third`: use `offset(1).first()`.",
      'A Relation’s equality conditions go over what is given, in every bulk write: `Post.where({ userId: 1 }).insert({ title: "Hi", userId: 2 })` writes `userId: 1`.',
      "A number with many digits, or a very large or small one, can be stored as the number next to it: `0.9103171217409103` becomes `0.9103171217409104`.",
    ];

    expect(caught.filter((sentence) => colonChains(sentence).length === 0)).toEqual([]);
  });

  test("skips a list item's bold label, whose colon belongs to the label, and table rows", () => {
    expect(colonChains("- **Errors:** a write that can’t be prepared is refused.")).toEqual([]);
    expect(colonChains("- **Names**: `snake_case` becomes `camelCase`.")).toEqual([]);
    expect(colonChains("- **Across databases** ([#435]): an association is read per hop.")).toEqual(
      [],
    );
    expect(colonChains("| Low | Fixed before merging: `init` writes nothing |")).toEqual([]);
    expect(colonChains("- **Hidden attributes** still print: they keep values out.")).toEqual([
      "they keep values out",
    ]);
  });
});
