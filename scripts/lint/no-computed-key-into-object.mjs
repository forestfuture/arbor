// The repo's lint rule that the library doesn't copy keys into a plain object by assignment, where a `__proto__` key sets its prototype instead (#122, #433, #473).
import { defineRule } from "vite-plus/lint/plugins";
import { unwrapped } from "./expressions.mjs";
import { assignedValues, followingOnce } from "./variables.mjs";

/** The `Object` methods whose result is a plain object, its prototype `Object.prototype`. */
const makesPlainObject = new Set(["fromEntries", "assign"]);

/** Whether `node` makes a plain object: `{ … }`, `Object.fromEntries(…)` or `Object.assign(…)`. */
function isPlainObject(node) {
  const value = unwrapped(node);
  if (value?.type === "ObjectExpression") return true;
  if (value?.type !== "CallExpression" || value.callee.type !== "MemberExpression") return false;
  const { object, property, computed } = value.callee;
  if (computed || object.type !== "Identifier" || object.name !== "Object") return false;
  return makesPlainObject.has(property.name);
}

/** The variables `node` may name, through a choice between two: `(a ? b : c)` is `b` and `c`. */
function namedIn(node) {
  const value = unwrapped(node);
  if (value?.type === "Identifier") return [value];
  if (value?.type !== "ConditionalExpression") return [];
  return [...namedIn(value.consequent), ...namedIn(value.alternate)];
}

/** Whether `target` is `object[key]`, its key computed and not a literal: `row[name]`, not `row[0]`. */
function isComputedKey(target) {
  return (
    target.type === "MemberExpression" && target.computed && target.property.type !== "Literal"
  );
}

export default defineRule({
  meta: {
    messages: {
      computedKeyIntoObject:
        "`{{name}}` is a plain object, so assigning a `__proto__` key sets its prototype instead " +
        "of adding the key (#122, #433). Build it whole with `Object.fromEntries`, or use a " +
        "`Map`. If its keys can only be names the code declares, opt out with a reason after `--`.",
    },
  },
  create(context) {
    return {
      AssignmentExpression(assignment) {
        const target = assignment.left;
        if (!isComputedKey(target)) return;
        for (const identifier of namedIn(target.object)) {
          const values = followingOnce(context, assignedValues)(identifier) ?? [];
          if (!values.some(isPlainObject)) continue;
          context.report({
            node: target,
            messageId: "computedKeyIntoObject",
            data: { name: identifier.name },
          });
        }
      },
    };
  },
});
