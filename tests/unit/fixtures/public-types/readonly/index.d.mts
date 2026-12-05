interface Join {
  table: string;
}
interface Column {
  name: string;
}
export declare function select(joins: readonly Join[], key: keyof Column): void;
