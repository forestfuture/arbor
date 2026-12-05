/**
 * The attributes of a record type, excluding methods.
 * @unnamed
 */
type AttributesOf<M> = Omit<M, "save">;
/** What hasMany takes. */
interface HasManyOptions {
  dependent?: boolean;
}
export declare function attributes<M>(record: M): AttributesOf<M>;
export declare function hasMany(name: string, options?: HasManyOptions): void;
