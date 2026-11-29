// Which names a scope can't take, and what each clashes with, for a plain scope and an enum's.

/**
 * Why a scope can't be named `name`, as the clause after "which" in an error, or undefined: it's
 * a Function method, which every class has and the scope would hide (`bind`, `call`); it's
 * "then", which would make Relations awaitable; or, as `isTaken` decides, it's a Relation method
 * or a Model static. `isTaken` is the caller's, since the command checks against the app's own
 * library.
 */
export function scopeNameClash(
  name: string,
  isTaken: (name: string) => boolean,
): string | undefined {
  if (name in Function.prototype) return "is the name of a Function method";
  if (name === "then") return "would make its Relations awaitable";
  if (isTaken(name)) return "is the name of a Relation method or a Model static";
  return undefined;
}
