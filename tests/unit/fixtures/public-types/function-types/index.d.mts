interface Methods {
  count(): number;
}
interface Row {
  id: number;
}
export type Collection = () => Methods;
export interface Rows {
  [key: string]: Row;
}
