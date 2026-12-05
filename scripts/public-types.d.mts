// The type of the public-types check, for its tests to import.

/** A type a published signature names that no entry exports. */
export interface UnexportedType {
  /** The type's name. */
  type: string;
  /** The declarations whose signatures name it. */
  usedBy: string[];
  /** The built file that declares it. */
  file: string;
}

export declare function unexportedTypes(dir: string, entries: readonly string[]): UnexportedType[];
