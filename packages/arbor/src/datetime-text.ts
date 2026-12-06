// A datetime as its database is sent it (#697): the ISO text a datetime attribute is stored as, or, where its writer's `datetimeText` asks for it, the same instant as zoneless UTC text.

/**
 * How a writer's database is sent a datetime: `iso`, `2026-01-02T03:04:05.123Z`, or `zonelessUtc`, `2026-01-02 03:04:05.123`.
 * @unnamed
 */
export type DatetimeText = "iso" | "zonelessUtc";

/**
 * A datetime attribute's stored cell, bound: its ISO text, which MySQL's driver sends in the form
 * MySQL's writer's `datetimeText` names, and Arbor's other drivers as it is. `toSql()` and
 * `boundValue` read the ISO text.
 */
export class DatetimeCell {
  readonly iso: string;

  constructor(iso: string) {
    this.iso = iso;
  }
}

/** `iso`, an instant as `toISOString` writes it, in `form`. */
export function datetimeText(iso: string, form: DatetimeText): string {
  return form === "iso" ? iso : iso.replace("T", " ").replace(/Z$/, "");
}
