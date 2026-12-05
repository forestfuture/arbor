import { expectTypeOf, test } from "vite-plus/test";
import type {
  BelongsToOptions,
  ChangeOptions,
  CounterOptions,
  HasManyOptions,
  HasOneTouchOptions,
  Model,
  ModelClass,
  NormalizeOptions,
  ToPolymorphicOptions,
} from "@forestfuture/arbor";
import type { ColumnType, DecimalDigits } from "@forestfuture/arbor/cli";
import type { Database, SessionHandler } from "@forestfuture/arbor/d1";

// The types public signatures name, which an app can import by name (#455).
test("an app names the types the association, change and counter methods take", () => {
  expectTypeOf<ModelClass>().toBeConstructibleWith();
  expectTypeOf<HasManyOptions>().toHaveProperty("dependent");
  expectTypeOf<BelongsToOptions>().toHaveProperty("counterCache");
  expectTypeOf<HasOneTouchOptions<ModelClass>>().toHaveProperty("touch");
  expectTypeOf<ToPolymorphicOptions>().toHaveProperty("as");
  expectTypeOf<ChangeOptions>().toHaveProperty("from");
  expectTypeOf<CounterOptions<Model>>().toHaveProperty("touch");
  expectTypeOf<NormalizeOptions<string>>().toBeObject();
});

test("an adapter's command names a column's type and digits, and a D1 app its session handler", () => {
  expectTypeOf<"decimal">().toExtend<ColumnType>();
  expectTypeOf<DecimalDigits>().toHaveProperty("precision");
  expectTypeOf<SessionHandler>().parameter(0).toEqualTypeOf<Database>();
});
