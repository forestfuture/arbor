// The repo's lint rule that a test deletes rows only before it starts asserting (#756).
import { defineRule } from "vite-plus/lint/plugins";
import { chainRoot, isExpect } from "./test-calls.mjs";

/** The functions that take a test's body. */
const testFunctions = new Set(["test", "it"]);

/**
 * The calls that delete rows, by name on any receiver: a record's, a Relation's and a Model's,
 * an association's, a batch's, and another API's, such as the Better Auth adapter's `deleteMany`.
 */
const deletes = new Set([
  "delete",
  "deleteAll",
  "deleteBy",
  "deleteMany",
  "destroy",
  "destroyAll",
  "destroyBy",
  "destroyOrThrow",
]);

/** The text a string or a template starts with, if `node` is one. */
function leadingText(node) {
  if (node?.type === "TemplateLiteral") return node.quasis[0].value.cooked;
  return node?.type === "Literal" && typeof node.value === "string" ? node.value : undefined;
}

/**
 * Whether `call` deletes rows: a call of one of `deletes`, or one given a raw `DELETE` as its
 * first argument (`harness.exec("DELETE FROM …")`).
 */
function isDelete(call) {
  const { callee } = call;
  const named =
    callee.type === "MemberExpression" && !callee.computed && deletes.has(callee.property.name);
  return named || /^\s*DELETE\b/i.test(leadingText(call.arguments[0]) ?? "");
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

/**
 * The statement `node` is in. A report starts on its first line, so an opt-out on the line
 * before it applies even when the formatter breaks the call over several lines.
 */
function statementOf(node) {
  let at = node;
  while (at.parent && !/Statement$|Declaration$/.test(at.type)) at = at.parent;
  return at;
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
    // made since, which an assertion after them reports.
    const tests = [];
    return {
      CallExpression(node) {
        if (testFunctions.has(chainRoot(node.callee))) {
          tests.push({ node, asserted: false, deletes: [] });
          return;
        }
        const test = tests.at(-1);
        if (test === undefined) return;
        if (isExpect(node)) {
          for (const call of test.deletes) {
            context.report({ node: statementOf(call), messageId: "deleteBetween" });
          }
          test.deletes = [];
          test.asserted = true;
        } else if (test.asserted && isDelete(node) && !isAsserted(node, test.node)) {
          test.deletes.push(node);
        }
      },
      "CallExpression:exit"(node) {
        if (tests.at(-1)?.node === node) tests.pop();
      },
    };
  },
});
