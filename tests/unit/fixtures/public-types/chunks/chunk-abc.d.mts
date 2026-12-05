interface HasManyOptions {
  dependent?: boolean;
}
interface Init$1 {
  name: string;
}
declare function hasMany(name: string, options?: HasManyOptions, init?: Init$1): void;
export { HasManyOptions as n, hasMany as t };
