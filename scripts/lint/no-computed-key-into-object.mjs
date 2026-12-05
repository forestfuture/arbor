// The repo's lint rule that the library doesn't copy keys into an object literal by assignment, where a `__proto__` key sets its prototype instead (#122, #433, #473).
import { defineRule } from "vite-plus/lint/plugins";
import { declaredInit, followingOnce } from "./variables.mjs";

/** The kinds of node that only add a type to the expression inside them. */
const typeOnly = new Set(["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression"]);

/** `node` without the type assertions around it: `{} as Row` is the `{}`. */
function unwrapped(node) {
  let inner = node;
  while (typeOnly.has(inner?.type)) inner = inner.expression;
  return inner;
}

/** Whether `target` is `object[key]`, its key computed and not a literal: `row[name]`, not `row[0]`. */
function isComputedKey(target) {
  return (
    target.type === "MemberExpression" &&
    target.computed &&
    target.object.type === "Identifier" &&
    target.property.type !== "Literal"
  );
}

export default defineRule({
  meta: {
    messages: {
      computedKeyIntoObject:
        "`{{name}}` is an object literal, so assigning a `__proto__` key sets its prototype " +
        "instead of adding the key (#122, #433). Build it with `Object.fromEntries`, or use a " +
        "`Map`. If its keys can only be names the code declares, opt out with a reason after `--`.",
    },
  },
  create(context) {
    return {
      AssignmentExpression(assignment) {
        const target = assignment.left;
        if (!isComputedKey(target)) return;
        const init = unwrapped(followingOnce(context, declaredInit)(target.object));
        if (init?.type !== "ObjectExpression") return;
        context.report({
          node: target,
          messageId: "computedKeyIntoObject",
          data: { name: target.object.name },
        });
      },
    };
  },
});
