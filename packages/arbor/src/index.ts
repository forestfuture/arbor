// The core's public API: everything an app imports from it. Adapters use ./for-adapters.ts too.
// What a generated schema's `adapter` is: an app that emits declarations names it from here (#948).
export type { SchemaAdapter } from "./adapter.ts";
export { belongsTo, hasMany, hasOne } from "./association-fields.ts";
export type {
  AssociationOptions,
  BelongsTo,
  HasMany,
  HasManyCollection,
  HasManyDependent,
  HasManyThrough,
  HasOne,
  HasOneDependent,
  HasOneThrough,
  ThroughDependent,
  ThroughOptions,
  PolymorphicBelongsTo,
} from "./associations.ts";
export type {
  BelongsToOptions,
  HasManyOptions,
  HasOneTouchOptions,
  PolymorphicBelongsToOptions,
  ToPolymorphicOptions,
} from "./association-fields.ts";
export { batch, type BatchEntry, type BatchResults } from "./batch.ts";
export type { Batch } from "./batch-builder.ts";
export type { RelationsFor } from "./database.ts";
export {
  abort,
  AssociationNotLoaded,
  ReadonlyAssociation,
  ReadonlyAttribute,
  ReadonlyRecord,
  AbortAfterPersistence,
  CallbackAbort,
  CheckViolation,
  ConstraintViolation,
  ArborError,
  DecryptionFailed,
  DeleteRestriction,
  IncompatibleRelation,
  IrreversibleOrder,
  InvalidForeignKey,
  InvalidModel,
  InvalidToken,
  MissingAttribute,
  NoDatabase,
  NotNullViolation,
  ParameterMissing,
  RecordDestroyed,
  RecordNotDestroyed,
  RecordInvalid,
  RecordNotFound,
  RecordNotSaved,
  RecordNotUnique,
  SoleRecordExceeded,
  StaleRecord,
  type StaleAction,
  type ReadonlyAction,
  StrictValidationFailed,
  TooManyBoundValues,
  UnknownAssociation,
  UnknownAttribute,
  UnknownModelName,
} from "./errors.ts";
export type { CacheOptions, QueryEvent, QueryListener } from "./executor.ts";
export type { FilterAttribute } from "./filtering.ts";
export { Errors, type ValidationError } from "./errors-collection.ts";
export type {
  AttributeErrorMessages,
  ErrorMessage,
  ErrorMessages,
  LocaleOption,
  RestrictMessages,
} from "./error-messages.ts";
export {
  Model,
  type ChangeOptions,
  type ModelClass,
  type ScopeStatic,
  type TableAttributes,
} from "./model.ts";
export type { NormalizeOptions } from "./normalization.ts";
export type { CounterOptions } from "./counters.ts";
export { withDatabase } from "./current-database.ts";
export { withLocale } from "./current-locale.ts";
export type { LocaleFile, LocaleFileModel, LocaleFiles } from "./locale-files.ts";
export type { DatabaseSchema, TableSchema, TableSchemas } from "./generated-model.ts";
export { defineSchema } from "./define-schema.ts";
export type { Comparable, ComparisonBound, ComparisonOptions } from "./comparison-validation.ts";
export type { NumericalityOptions } from "./numericality-validation.ts";
export type {
  AssociatedValidationOptions,
  LengthOptions,
  UniquenessOptions,
  ValidationOptions,
} from "./validations.ts";
export type {
  SaveOptions,
  ValidationCallbackOptions,
  ValidationContext,
  ValidationContexts,
} from "./validation-context.ts";
export type { EpochStorage } from "./epoch-storage.ts";
export type { AttributeConversions } from "./attribute-conversions.ts";
export type { AttributeSpec, AttributeSpecs, AttributeType } from "./metadata.ts";
export { type CustomType, defineType } from "./custom-types.ts";
export type { PasswordAlgorithm } from "./password-algorithm.ts";
export type { SecurePasswordOptions } from "./secure-passwords.ts";
export { generateSecureToken, type SecureTokenOptions } from "./secure-tokens.ts";
export type { Duration } from "./durations.ts";
export type { FindSignedOptions, SignedIdOptions } from "./signed-ids.ts";
export type { EncryptedOptions } from "./encrypted-attributes.ts";
export type { EncryptionEnv, EncryptionKeys } from "./encryption-keys.ts";
export type { SigningEnv, SigningSecrets } from "./signing-secret.ts";
export type { TokenForOptions } from "./tokens-for.ts";
export { Relation } from "./relation.ts";
export type { Scope, ScopeMethods, Scoped } from "./relation-scopes.ts";
export type { GroupedRelation } from "./grouping.ts";
export type { Init } from "./record-creation.ts";
export type {
  Conditions,
  InsertOptions,
  OrderSpec,
  Returning,
  UpsertOptions,
  OnDuplicate,
  WhereConditions,
} from "./relation-checks.ts";
export type { CountlessPage, Page, PageOptions } from "./pagination.ts";
export type { IterationOptions } from "./batch-iteration.ts";
export type { InOrderOfOptions } from "./list-order.ts";
export type { QueryPart } from "./query-rewrites.ts";
export type { QuerySql } from "./compiler.ts";
export type { ReturnedRow, Statement, WriteResult } from "./statement.ts";
export type { TouchOptions } from "./touch.ts";
export type { RecordStatement } from "./record-statement.ts";
export { between, gt, gte, lt, lte, type Comparison } from "./comparisons.ts";
export {
  contains,
  endsWith,
  eq,
  startsWith,
  type CaseOptions,
  type TextMatch,
  type TextValue,
} from "./text-matches.ts";
export {
  column,
  incoming,
  sql,
  type ColumnReference,
  type ColumnValue,
  type IncomingReference,
  type SafeSql,
} from "./sql.ts";
