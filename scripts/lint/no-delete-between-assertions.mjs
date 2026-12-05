// The repo's lint rule that a test deletes rows only before it starts asserting (#756).
import { defineRule } from "vite-plus/lint/plugins";
import { chainRoot, isExpect, isTestCall, statementOf } from "./test-calls.mjs";

// What the rule can't see, and leaves alone: a delete inside a helper called between assertions,
// a method named by a computed key (`record["destroy"]()`), and a raw DELETE whose text is built
// elsewhere and passed in a variable. A delete in a hook such as `afterEach` isn't in a test.

/**
 * The calls that delete rows, by name on any receiver: a record's, a Relation's and a Model's,
 * an association's, a batch's, and another API's, such as the Better Auth adapter's `deleteMany`.
 */
const deleteMethods = new Set([
  "delete",
  "deleteAll",
  "deleteBy",
  "deleteMany",
  "destroy",
  "destroyAll",
  "destroyBy",
  "destroyOrThrow",
]);

/** The text a string, a template or a tagged template (`sql\`…\``) starts with, if `node` is one. */
function leadingText(node) {
  const template = node?.type === "TaggedTemplateExpression" ? node.quasi : node;
  if (template?.type === "TemplateLiteral") return template.quasis[0].value.cooked;
  return node?.type === "Literal" && typeof node.value === "string" ? node.value : undefined;
}

/**
 * Whether `call` deletes rows: a call of one of `deleteMethods`, or one given a raw `DELETE …
 * FROM` as its first argument (`harness.exec("DELETE FROM …")`, MySQL's `DELETE IGNORE FROM`
 * and `DELETE posts, comments FROM …` too).
 */
function isDelete(call) {
  const { callee } = call;
  const named =
    callee.type === "MemberExpression" &&
    !callee.computed &&
    deleteMethods.has(callee.property.name);
  return named || /^\s*DELETE\b[^;]*?\bFROM\b/i.test(leadingText(call.arguments[0]) ?? "");
}

/**
 * Whether `node` is part of an assertion, inside `test`: given to `expect`
 * (`await expect(record.destroy()).rejects…`) or to its matcher. That assertion checks the
 * delete itself.
 */
function isAsserted(node, test) {
  for (let at = node.parent; at && at !== test; at = at.parent) {
    if (at.type === "CallExpression" && chainRoot(at.callee) === "expect") return true;
  }
  return false;
}

export default defineRule({
  meta: {
    messages: {
      deleteBetween:
        "This test deletes rows between its assertions: that's two behaviors, so two tests. " +
        "Deleting rows before the first assertion is setup. If it's one behavior, opt out with " +
        "the reason after `--`.",
    },
  },
  create(context) {
    // The tests being walked, innermost last: whether each has asserted yet, and the deletes
    // pending since, which an assertion after them reports.
    const tests = [];
    return {
      CallExpression(node) {
        if (isTestCall(node)) {
          tests.push({ node, asserted: false, pending: [] });
          return;
        }
        const test = tests.at(-1);
        if (test === undefined) return;
        if (isExpect(node)) {
          for (const call of test.pending) {
            context.report({ node: statementOf(call), messageId: "deleteBetween" });
          }
          test.pending = [];
          test.asserted = true;
        } else if (test.asserted && isDelete(node) && !isAsserted(node, test.node)) {
          test.pending.push(node);
        }
      },
      "CallExpression:exit"(node) {
        if (tests.at(-1)?.node === node) tests.pop();
      },
    };
  },
});
