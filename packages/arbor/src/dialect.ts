// What a database needs that its writer doesn't write: its byte limit.

/** What a database needs in its own form that its writer doesn't write: its byte limit. */
export interface Dialect {
  /**
   * The most UTF-8 bytes one bound value may hold, when the database caps it: a bulk write whose
   * rows would pass it is sent as several statements, in one atomic batch (#392).
   */
  maxValueBytes?: number;
}
