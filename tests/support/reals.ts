// The numbers the real-attribute properties write (#775, #784), and how they compare once read back.
import * as fc from "fast-check";

/** Any finite double: a real attribute refuses NaN and Infinity. */
const doubles = fc.double({ noNaN: true, noDefaultInfinity: true });

/**
 * A number as an app holds one, such as `Math.random()` scaled by a power of ten: most have 16
 * or 17 digits, and print without an exponent. Any double is mostly one that needs an exponent.
 */
const everydayNumbers = fc
  .tuple(
    fc.integer({ min: 1, max: Number.MAX_SAFE_INTEGER }),
    fc.integer({ min: -3, max: 12 }),
    fc.boolean(),
  )
  .map(([digits, exponent, negative]) => (negative ? -1 : 1) * (digits / 2 ** 53) * 10 ** exponent);

/** Up to four different numbers a real attribute can hold, -0 and 0 counting as one. */
export const realLists = fc.uniqueArray(fc.oneof(everydayNumbers, doubles), {
  minLength: 1,
  maxLength: 4,
  comparator: "SameValueZero",
});

/** `number`, with -0 as 0: D1 and SQLite store -0 as 0, where Postgres and MySQL keep it. */
export const withoutNegativeZero = (number: number | null) => (number === 0 ? 0 : number);
