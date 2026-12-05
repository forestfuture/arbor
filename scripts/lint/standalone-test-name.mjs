// The repo's lint rule that a test's name stands alone, with no word leaning on a sibling (#302).
import { defineRule } from "vite-plus/lint/plugins";
import { chainRoot, testName } from "./test-calls.mjs";

/**
 * Words that make a name lean on the test before it: "redirects HEAD too", and a name that opens
 * with "…", "...", "and" or "so", going on from that test's name, or reads "as null is", comparing
 * with it. A pattern with a `word` group names only that part of the name in the message.
 */
const leaningWords = [
  /\btoo\b/i,
  /\balso\b/i,
  /\bas well\b(?! as\b)/i,
  /\bso do(es)?\b/i,
  /^so\b(?!-)/i,
  /^(?<word>as)\b.*\b(is|does)[.!?]?$/i,
  /^(…|\.\.\.)/,
  /^[Aa]nd\s/,
];

/** A name whose second word is "they", "them", "their" or "theirs": "signs them in". */
const secondWordPronoun = /^\S+ (they|them|theirs?)\b/i;

/** Words ending in "s" that name one thing, or none. */
const notPlural = new Set(["is", "as", "us", "has", "was", "does", "its", "his", "this"]);

/** A value in a name: a test.each() placeholder (`%s`, `$who`) or a template literal's `${…}`. */
const nameValue = /%[sdifjo#]|\$/;

/**
 * Whether a text has a word that looks plural, which a second-word pronoun can point at. A value
 * in it may be one, so it counts.
 */
function hasPlural(text) {
  if (nameValue.test(text)) return true;
  const words = text.match(/\b\w*[^\Ws]s\b/g) ?? [];
  return words.some((w) => !notPlural.has(w.toLowerCase()));
}

/** The names of the describes a call is inside, innermost first. */
function describeNames(node) {
  const names = [];
  for (let n = node.parent; n; n = n.parent) {
    const name = n.type === "CallExpression" && chainRoot(n.callee) === "describe" && testName(n);
    if (name) names.push(name);
  }
  return names;
}

/**
 * A name's second-word pronoun with nothing in its describes to point at, so it points at the test
 * before: "signs them in" after "signs a person up".
 */
function strayPronoun(node, name) {
  const pronoun = name.match(secondWordPronoun)?.[1];
  return pronoun && !describeNames(node).some(hasPlural) ? pronoun : undefined;
}

/** The word in a name that leans on another test, or undefined when it stands alone. */
function leaningWord(node, name) {
  const match = leaningWords.map((w) => name.match(w)).find(Boolean);
  return match ? (match.groups?.word ?? match[0]) : strayPronoun(node, name);
}

export default defineRule({
  meta: {
    messages: {
      leans:
        'The name "{{name}}" leans on another test with "{{word}}". Say what this test shows on ' +
        "its own, or opt out with a reason after `--`.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const name = testName(node);
        const word = name === undefined ? undefined : leaningWord(node, name);
        if (word === undefined) return;
        context.report({ node: node.arguments[0], messageId: "leans", data: { name, word } });
      },
    };
  },
});
