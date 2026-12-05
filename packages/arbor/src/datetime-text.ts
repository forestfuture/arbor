// A datetime as its database is sent it (#697): the ISO text a datetime attribute is stored as, or, where the adapter's `datetimeText` asks for it, the same instant as zoneless UTC text.

/**
 * How an adapter's database is sent a datetime: `iso`, `2026-01-02T03:04:05.123Z`, or `zonelessUtc`, `2026-01-02 03:04:05.123`.
 * @unnamed
 */
export type DatetimeText = "iso" | "zonelessUtc";

/**
 * A datetime attribute's stored cell, bound: its ISO text, which the executor sends in the form
 * its adapter's `datetimeText` names. Anything that reads a bound value without an adapter
 * (`toSql()`, a driver's `boundValue`) reads the ISO text.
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
