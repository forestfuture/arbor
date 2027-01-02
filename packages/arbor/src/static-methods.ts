// How a static every Model inherits is defined on Model: a plain method a class can override.

/** `method` as the static `name` of `base`, named and described as a class's own static is. */
export function defineStatic(
  base: object,
  name: string,
  method: (...args: never) => unknown,
): void {
  Object.defineProperty(method, "name", { value: name });
  Object.defineProperty(base, name, { value: method, writable: true, configurable: true });
}
