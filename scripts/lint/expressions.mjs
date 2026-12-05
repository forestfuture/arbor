// Reading an expression past the type assertions around it, for the repo's lint rules.

/** The kinds of node that only add a type to the expression inside them. */
const typeOnly = new Set(["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression"]);

/** `node` without the type assertions around it: `{ … } as never` is the `{ … }`. */
export function unwrapped(node) {
  let inner = node;
  while (typeOnly.has(inner?.type)) inner = inner.expression;
  return inner;
}
