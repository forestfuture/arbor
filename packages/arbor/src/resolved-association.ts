// An association resolved for one owner: which attributes link the records (a polymorphic one's type too, #60), in what order, which database its records are on, and what nullifying them clears.
// associations.ts imports this module too; both uses are at call time, never at load.
import { readyModel, type AssociationDefinition } from "./associations.ts";
import { type Attribute, attributeFor, noMatch } from "./attribute.ts";
import { isMixedType } from "./linked-keys.ts";
import { asStored } from "./normalized-values.ts";
import { AmongRows, LinkedTo, type QueryDescription } from "./query.ts";
import { currentExecutorOf } from "./current-database.ts";
import { InvalidModel, UnknownModelName } from "./errors.ts";
import type { Executor } from "./executor.ts";
import type { KeyAttributes } from "./loaded-associations.ts";
import { associationOf } from "./association-fields.ts";
import { schemaAdapter } from "./generated-model.ts";
import type { Model, ModelClass } from "./model.ts";
import { isSameNames, keyIdentity, keyNames, linkKey, namesIn } from "./primary-key.ts";
import { type LinkedValue, state } from "./record-state.ts";
import { queryOf } from "./query.ts";
import { applyScope, linkedToOwner } from "./relation-scopes.ts";
import type { Scope, Scoped } from "./relation-scopes.ts";
import { relationFor } from "./scoped-relation.ts";
import { sourceNameOf } from "./through-associations.ts";
import { tableOwnerModelName } from "./table-names.ts";

/** The attributes that link two Models' records: each of the owner's equals the target's in its place. */
export interface LinkedAttributes {
  readonly ownerAttributes: readonly string[];
  readonly targetAttributes: readonly string[];
}

/**
 * How an association links records: the owner's `ownerAttributes` equal the target's
 * `targetAttributes`, one for most (#1011). For belongsTo that's owner.foreignKey =
 * target.primaryKey; for hasMany/hasOne it's owner.primaryKey = target.foreignKey. The one place
 * this is decided.
 */
export function linkOf(
  definition: AssociationDefinition,
  owner: ModelClass,
  target: ModelClass,
  label = owner.name,
): LinkedAttributes {
  const isOwners = definition.kind === "belongsTo";
  const pointedAt = isOwners ? target : owner;
  const foreignKey = namesIn(definition.foreignKey);
  const key = namesIn(definition.primaryKey ?? pointedAt.primaryKey);
  if (foreignKey.length !== key.length) {
    throw new InvalidModel(`${label} ${unpaired(definition, pointedAt, key)}`);
  }
  return isOwners
    ? { ownerAttributes: foreignKey, targetAttributes: key }
    : { ownerAttributes: key, targetAttributes: foreignKey };
}

/**
 * Why an association's foreign key doesn't pair with `key`, of the Model it points at (#1011). One
 * attribute isn't paired with a composite key's `id`, which may be several owners' (#650).
 */
function unpaired(
  { foreignKey, primaryKey, targets, as }: AssociationDefinition,
  { name }: ModelClass,
  key: readonly string[],
): string {
  const listed = key.join(", ");
  const names = namesIn(foreignKey);
  if (names.length !== 1 || primaryKey !== undefined) {
    return `links ${names.length} attribute${names.length === 1 ? "" : "s"} (${names.join(", ")}) to ${key.length} of ${name}'s (${listed}); foreignKey and primaryKey pair in order, so give as many of each`;
  }
  const byOne = `name the one it links by, as in primaryKey: "${key.at(-1)}", which must be unique by itself`;
  // A polymorphic association links by one attribute alone.
  const isPolymorphic = targets !== undefined || as !== undefined;
  const paired = JSON.stringify([...key.slice(0, -1), ...names]).replaceAll(",", ", ");
  const hint = isPolymorphic
    ? byOne
    : `pair each with one of its own, as in foreignKey: ${paired}, or ${byOne}`;
  return `links by ${name}'s primary key, which is several attributes (${listed}); ${hint}`;
}

/** Whether `one` is the other side of `other`: linked by the same attributes of the same records. */
export function isOtherSide(one: LinkedAttributes, other: LinkedAttributes): boolean {
  return (
    isSameNames(one.ownerAttributes, other.targetAttributes) &&
    one.ownerAttributes.every((name, index) => {
      const pair = other.targetAttributes.indexOf(name);
      return other.ownerAttributes[pair] === one.targetAttributes[index];
    })
  );
}

/**
 * The two associations a through association (#59) reaches its records by: `via`, one of its
 * owner's, and `source`, one of `via`'s target's, whose target is its own.
 */
export interface Hops {
  via: ResolvedAssociation;
  source: ResolvedAssociation;
}

/**
 * One declared association of one Model, worked out once: its target Model (made ready for
 * use), the attributes that link the two, and the queries for its records, with its scope and
 * order. Everything that reads, preloads, writes or destroys through an association asks this,
 * so they agree on how records are linked and ordered.
 */
export class ResolvedAssociation {
  readonly owner: ModelClass;
  readonly name: string;
  readonly definition: AssociationDefinition;
  /** The owner's attributes holding the link (a foreign key for belongsTo, a key otherwise). */
  readonly ownerAttributes: readonly string[];
  /**
   * A polymorphic belongsTo's (#60): one association to each Model it lists, each linking the
   * records whose type names it. Any other association is its own one branch.
   */
  readonly branches: readonly ResolvedAssociation[];
  /**
   * A polymorphic link's type (#60): the attribute naming a Model, on the owner for a
   * belongsTo, and the name it holds for this association's records.
   */
  readonly type: { attribute: string; value: string } | undefined;
  /** For a through association (#59), the associations it reaches its records by. */
  readonly hops: Hops | undefined;
  readonly #link: Link | undefined;
  /** Its attributes, resolved once: a preload asks for them for each record. */
  #ownerKeys: readonly Attribute[] | undefined;
  #targetKeys: readonly Attribute[] | undefined;

  /** One association; for a polymorphic belongsTo, `target` is one of its Models (a branch). */
  constructor(owner: ModelClass, name: string, target?: ModelClass) {
    this.owner = owner;
    this.name = name;
    this.definition = associationOf(owner, name);
    this.ownerAttributes = namesIn(this.definition.foreignKey);
    const listed = this.definition.targets?.();
    if (listed !== undefined && target === undefined) {
      this.branches = listed.map((each) => new ResolvedAssociation(owner, name, each));
      this.type = undefined;
      this.hops = undefined;
      this.#link = undefined;
      return;
    }
    const linked = target ?? this.definition.target();
    // A Model reached only through an association is still verified and gets its accessors.
    readyModel(linked);
    this.hops = hopsOf(owner, name, this.definition);
    this.#link = linkFor(this.definition, owner, linked, this.hops);
    this.ownerAttributes = this.#link.ownerAttributes;
    this.type = typeOf(this.definition, owner, this.#link.target);
    this.branches = [this];
  }

  /** The target Model: a polymorphic belongsTo has one per branch. */
  get target(): ModelClass {
    return this.#linked.target;
  }

  /**
   * The target's attributes that `ownerAttributes` link to, in the same order. Those of an
   * association through another (#59) aren't paired: they're its last hop's, and the owner's its first's.
   */
  get targetAttributes(): readonly string[] {
    return this.#linked.targetAttributes;
  }

  /**
   * Whether its target is on another database than its owner (#228): both Models' schemas name
   * a database, and not the same one. Then its records are read and written there.
   */
  get isCrossDatabase(): boolean {
    return this.#linked.isCrossDatabase;
  }

  get #linked(): Link {
    if (this.#link === undefined) {
      throw new Error(`${this.label} has no single target; use the branch for a record`);
    }
    return this.#link;
  }

  /**
   * The owner's attributes its loaded records are kept for: its key, and a polymorphic
   * belongsTo's type too (#60), so changing either reads again.
   */
  get keyAttributes(): KeyAttributes {
    const { kind, foreignType } = this.definition;
    if (kind === "belongsTo" && foreignType !== undefined) return belongsToKeys(this.definition);
    const [only, ...others] = this.ownerAttributes;
    return others.length === 0 ? only! : this.ownerAttributes;
  }

  /**
   * Whether it's a polymorphic belongsTo itself, resolved into a branch per listed Model, rather
   * than one of its branches or any other association (#60).
   */
  get isBranched(): boolean {
    return this.#link === undefined;
  }

  /**
   * Whether it's a polymorphic belongsTo (#60), whose record may be of several Models: itself, or
   * one of its branches.
   */
  get isPolymorphic(): boolean {
    return this.definition.targets !== undefined;
  }

  /**
   * The branch for the record `owner` points at: the one its type names, or none when its type
   * is null; `UnknownModelName` when it names none of them. Any other association is its own.
   */
  branchForOwner(owner: Model): ResolvedAssociation | undefined {
    if (!this.isPolymorphic) return this;
    const value = owner[state].read(this.definition.foreignType!);
    if (value === null) return undefined;
    const branch = this.branches.find((each) => each.type!.value === value);
    if (branch !== undefined) return branch;
    const listed = this.branches.map(({ type }) => type!.value).join(", ");
    throw new UnknownModelName(
      `${this.label} has the type ${JSON.stringify(value)}, which is none of its Models: ${listed}`,
    );
  }

  /** The branch whose Model `record` is of, if any. */
  branchForRecord(record: Model): ResolvedAssociation | undefined {
    return this.branches.find((branch) => record instanceof branch.target);
  }

  /** `User.posts`: how the association is named in messages. */
  get label(): string {
    return `${this.owner.name}.${this.name}`;
  }

  /**
   * Where its records are for an owner on `executor`: the owner's database, or for an
   * association to another database, the target's current one, as its statics find it.
   */
  targetExecutor(executor: Executor): Executor {
    return this.isCrossDatabase ? currentExecutorOf(this.target) : executor;
  }

  /** The target's records for an owner on `executor`, with the association's scope applied. */
  all(executor: Executor): Scoped<Model> {
    // A through association's records are its source's, with the source's scope too.
    const relation =
      this.hops?.source.all(executor) ??
      this.#ofOwnersType(relationFor(this.targetExecutor(executor), this.target) as Scoped<Model>);
    const { scope } = this.definition;
    if (scope === undefined) return relation;
    return relation[applyScope](this.label, scope as Scope<Model>, []) as Scoped<Model>;
  }

  /**
   * `relation`, for a hasMany or hasOne with `as` (#60), narrowed to the records whose type is
   * the owner's Model, so records built through it take that type too.
   */
  #ofOwnersType(relation: Scoped<Model>): Scoped<Model> {
    if (this.definition.as === undefined) return relation;
    const { attribute, value } = this.type!;
    return relation[linkedToOwner]({ [attribute]: value });
  }

  /**
   * The target's records linked to `key` (an owner's, as `keyOf` gives it), for an owner on `executor`,
   * the key as the target holds it (`asTargetKey`): a uuid only in its one form, as a preload or
   * a join links it (#588), so a key in another form finds none, and a Unix time as its integer
   * (#592). A record built through it takes the owner's key, cast from the owner's attribute.
   */
  linkedTo(executor: Executor, key: unknown): Scoped<Model> {
    if (this.hops === undefined) {
      const linked = this.asTargetKey(key);
      const relation = this.all(executor)[linkedToOwner](this.holding(linked));
      // A key of several attributes with a null links to nothing (#1011).
      const isNothing = linked === noMatch || (linked === null && this.#isByMany);
      return isNothing ? relation.none() : relation;
    }
    const { via, source } = this.hops;
    return source.narrowToLinked(executor, this.all(executor), via.linkedTo(executor, key));
  }

  /** Whether it links by several attributes (#1011), so its keys are tuples of their values. */
  get #isByMany(): boolean {
    return this.targetAttributes.length > 1;
  }

  /** The conditions that find the target's records holding `key`, as `asTargetKey` gives it. */
  holding(key: unknown): Record<string, unknown> {
    const isTuple = this.#isByMany && Array.isArray(key);
    return Object.fromEntries(
      this.targetAttributes.map((name, index) => [name, isTuple ? (key[index] as unknown) : key]),
    );
  }

  /**
   * An owner's key as the target's attributes hold it, or `noMatch` when they can't: a uuid only
   * in its one form (#588), and a datetime kept as a Unix time linking as the integer it stores
   * (#592).
   */
  asTargetKey(key: unknown): unknown {
    return asHeldBy(this.targetKeyAttributes, key, this.ownerKeyAttributes);
  }

  /**
   * A target's key as the owner's attributes hold it, or `noMatch`: the other way from
   * `asTargetKey`, for a query of owners by their targets' keys (#592).
   */
  asOwnerKey(key: unknown): unknown {
    return asHeldBy(this.ownerKeyAttributes, key, this.targetKeyAttributes);
  }

  /** What `asTargetKey`'s keys are the same by, in a `Map`: as the target's records store them. */
  targetLookup(key: unknown): unknown {
    const [attribute, ...others] = this.targetKeyAttributes;
    if (others.length === 0) return attribute!.lookupKey(key);
    if (!Array.isArray(key)) return key;
    const cells = this.targetKeyAttributes.map((each, index) => each.lookupKey(key[index]));
    return cells.includes(noMatch) ? noMatch : keyIdentity(cells);
  }

  /** What each of the target's attributes takes from `owner`'s, for a hasMany's or hasOne's record. */
  linksFrom(owner: Model): LinkedValue[] {
    return this.targetAttributes.map((attribute, index) => ({
      attribute,
      value: owner[state].read(this.ownerAttributes[index]!),
      from: this.ownerKeyAttributes[index]!,
    }));
  }

  /** What each of the owner's attributes takes from `record`'s, for a belongsTo's owner. */
  linksTo(record: Model): LinkedValue[] {
    return this.ownerAttributes.map((attribute, index) => ({
      attribute,
      value: record[state].read(this.targetAttributes[index]!),
      from: this.targetKeyAttributes[index]!,
    }));
  }

  /**
   * Writes `owner`'s key into a hasMany's or hasOne's `record`, cast from the owner's
   * attributes, so a Unix time is written as its integer (#592).
   */
  writeOwnersKey(record: Model, owner: Model): void {
    record[state].writeKeys(this.linksFrom(owner), this.name);
  }

  /** The owner's attributes holding the link, resolved: what a key copied from it is cast from. */
  get ownerKeyAttributes(): readonly Attribute[] {
    return (this.#ownerKeys ??= this.ownerAttributes.map((name) => attributeFor(this.owner, name)));
  }

  /** The target's attributes the owner's link to, resolved. */
  get targetKeyAttributes(): readonly Attribute[] {
    return (this.#targetKeys ??= this.targetAttributes.map((name) =>
      attributeFor(this.target, name),
    ));
  }

  /**
   * Whether two keys it pairs are of different kinds, text and an integer or a uuid (#596). Never
   * for an association through another: its keys are two hops apart, and each hop links its own.
   */
  get isMixedType(): boolean {
    if (this.hops !== undefined) return false;
    const targets = this.targetKeyAttributes;
    return this.ownerKeyAttributes.some((each, index) => isMixedType(each, targets[index]!));
  }

  /**
   * `relation`, of the target's records, narrowed with subqueries to those linked to a record
   * `owners` finds, through each hop of a through association.
   */
  narrowToLinked(
    executor: Executor,
    relation: Scoped<Model>,
    owners: Scoped<Model>,
  ): Scoped<Model> {
    if (this.hops === undefined) {
      const { targetAttributes, ownerAttributes } = this;
      return linkedToRecords(relation, targetAttributes, owners[queryOf], ownerAttributes);
    }
    const { via, source } = this.hops;
    const joined = via.narrowToLinked(executor, via.all(executor), owners);
    return source.narrowToLinked(executor, relation, joined);
  }

  /** Why records can't be created through the association for `owner`, which has no key. */
  refusalFor(owner: Model): string {
    const { name } = this.owner;
    return owner[state].isNew
      ? `the ${name} hasn't been saved; save the ${name} first`
      : `the ${name} has no ${this.#missingFrom(owner)}`;
  }

  /** The first of `owner`'s attributes the association links by that's null. */
  #missingFrom(owner: Model): string {
    const missing = this.ownerAttributes.find((name) => owner[state].read(name) === null);
    return missing ?? this.ownerAttributes[0]!;
  }

  /**
   * Whether `deleteAll()` on the association itself deletes the records (`dependent:
   * "destroy"` or `"deleteAll"`) rather than nullifying their foreign key.
   */
  get isDeletingOnDeleteAll(): boolean {
    const { dependent } = this.definition;
    return dependent === "destroy" || dependent === "deleteAll";
  }

  /**
   * Gives `record` its owner's type, for a hasMany or hasOne with `as` (#60): the name of the
   * owner's Model, which the other side's polymorphic belongsTo reads.
   */
  writeOwnersType(record: Model): void {
    if (this.definition.as === undefined) return;
    const { attribute, value } = this.type!;
    // The link's type, as its key, isn't normalized (#354).
    record[state].writeKey(attribute, value, this.name);
  }

  /**
   * The Model's name `record` holds as its type when it isn't its owner's, for a hasMany or
   * hasOne with `as` (#60); undefined when it's the owner's, or there's no type.
   */
  otherTypeOf(record: Model): string | null | undefined {
    if (this.definition.as === undefined) return undefined;
    const { attribute, value } = this.type!;
    const held = record[state].read(attribute) as string | null;
    return held === value ? undefined : held;
  }

  /**
   * The target's attributes a hasMany or hasOne sets to null to stop its records pointing at
   * the owner: the foreign key, or what `clearedIn` says of several, and with `as` the type too (#60).
   */
  get nullifiedAttributes(): readonly string[] {
    const { foreignType, as } = this.definition;
    const cleared = clearedIn(this.target, this.targetAttributes, this.label);
    return as === undefined ? cleared : [...cleared, foreignType!];
  }

  /** What a belongsTo writes to point at nothing: null, in each of its owner's attributes it clears. */
  get clearedLinks(): { attribute: string; value: null }[] {
    return clearedIn(this.owner, this.ownerAttributes, this.label).map((attribute) => ({
      attribute,
      value: null,
    }));
  }

  /** Throws `InvalidModel` for a belongsTo that `clearedLinks` can't clear, before anything is written. */
  requireClearable(): void {
    clearedIn(this.owner, this.ownerAttributes, this.label);
  }

  /** `nullifiedAttributes`, each set to null: what a nullifying `updateAll` writes. */
  get nullified(): Record<string, null> {
    return Object.fromEntries(this.nullifiedAttributes.map((each) => [each, null]));
  }

  /**
   * `relation` in the association's order: its scope's, then the target's primary key, so
   * lazy reads, preloads and dependents agree, and a hasOne on its one record.
   */
  inOrder(relation: Scoped<Model>): Scoped<Model> {
    return relation.order(
      Object.fromEntries(keyNames(this.target).map((name) => [name, "asc" as const])),
    );
  }

  /** A hasOne's record for `key`: the first linked to it, in the association's order. */
  firstLinkedTo(executor: Executor, key: unknown): Promise<Model | null> {
    return this.inOrder(this.linkedTo(executor, key)).first();
  }

  /**
   * The owner's key its targets are linked by: a belongsTo's foreign key, or for a
   * hasMany/hasOne the owner's key, null while the owner is new (it has no stored records). Of
   * several attributes, it's a tuple, or null when any is (#1011).
   */
  keyOf(owner: Model): unknown {
    if (this.hops !== undefined) return this.hops.via.keyOf(owner);
    if (this.definition.kind !== "belongsTo") {
      return owner[state].isNew ? null : this.heldBy(owner);
    }
    // A polymorphic belongsTo with no type points at nothing (#60).
    const { foreignType } = this.definition;
    if (foreignType !== undefined && owner[state].read(foreignType) === null) return null;
    return this.heldBy(owner);
  }

  /**
   * The target's records linked to `owner`'s saved key, which its row holds before any unsaved
   * change: what destroying the owner acts on, as its DELETE is by its saved key too (#1020). With
   * no saved key it has no records: never those that have no owner. A key that wasn't loaded
   * throws `MissingAttribute`.
   */
  linkedToSaved(owner: Model): Scoped<Model> {
    const key = this.#savedKeyOf(owner);
    const relation = this.linkedTo(owner[state].executor, key);
    return key === null ? relation.none() : relation;
  }

  /** `keyOf` as the owner's row holds it: a through association's is that of its first hop. */
  #savedKeyOf(owner: Model): unknown {
    if (this.hops !== undefined) return this.hops.via.#savedKeyOf(owner);
    const recordState = owner[state];
    if (recordState.isNew) return null;
    return linkKey(this.ownerAttributes.map((name) => recordState.savedValue(name)));
  }

  /** The key `owner`'s attributes hold now, though it may be new: `keyOf` says what it links to. */
  heldBy(owner: Model): unknown {
    return linkKey(this.ownerAttributes.map((name) => owner[state].read(name)));
  }

  /** The key `record`, one of its targets, is linked by, as its attributes hold it. */
  targetKeyOf(record: Model): unknown {
    return linkKey(this.targetAttributes.map((name) => record[state].read(name)));
  }
}

/** `key`, of the attributes `from`, as the attributes `to` hold it, or `noMatch` when one can't. */
function asHeldBy(to: readonly Attribute[], key: unknown, from: readonly Attribute[]): unknown {
  if (to.length === 1) return to[0]!.conditionFrom(key, from[0]!);
  if (!Array.isArray(key)) return key;
  const held = to.map((attribute, index) => attribute.conditionFrom(key[index], from[index]!));
  return held.includes(noMatch) ? noMatch : held;
}

/**
 * Which of `names`, the foreign key of a `holder` record, are set to null to unlink it: the one,
 * or of several (#1011) those that allow null and aren't part of the record's own primary key, so
 * a line item leaves its order but not its shop. `InvalidModel` when that leaves none.
 */
export function clearedIn(
  holder: ModelClass,
  names: readonly string[],
  label: string,
): readonly string[] {
  if (names.length === 1) return names;
  const cleared = names.filter(
    (name) => attributeFor(holder, name).isNullable && !keyNames(holder).includes(name),
  );
  if (cleared.length > 0) return cleared;
  throw new InvalidModel(
    `${label} can't be cleared: ${holder.name}'s ${names.join(", ")} are each NOT NULL or part of its primary key; let one be null`,
  );
}

/**
 * A through association's hops: `via`, the owner's association it names, and `source`, the
 * association of `via`'s target that reaches its records (checked when the owner was readied).
 */
function hopsOf(
  owner: ModelClass,
  name: string,
  definition: AssociationDefinition,
): Hops | undefined {
  if (definition.through === undefined) return undefined;
  const via = resolveAssociation(owner, definition.through);
  const source = sourceNameOf(name, definition, via.target)!;
  return { via, source: resolveAssociation(via.target, source) };
}

/**
 * The owner's attributes a belongsTo links by, read from its declaration alone: its foreign key,
 * and a polymorphic one's type (#60).
 */
export function belongsToKeys({
  foreignKey,
  foreignType,
}: AssociationDefinition): readonly string[] {
  const names = namesIn(foreignKey);
  return foreignType === undefined ? names : [...names, foreignType];
}

/** How a resolved association links its owner to one target Model. */
interface Link extends LinkedAttributes {
  target: ModelClass;
  isCrossDatabase: boolean;
}

/**
 * How `definition` links `owner` to `target`. A through association is linked to its owner as
 * its first hop is, and to its records as its last hop is (#59).
 */
function linkFor(
  definition: AssociationDefinition,
  owner: ModelClass,
  target: ModelClass,
  hops: Hops | undefined,
): Link {
  const attributes =
    hops === undefined
      ? linkOf(definition, owner, target)
      : {
          ownerAttributes: hops.via.ownerAttributes,
          targetAttributes: hops.source.targetAttributes,
        };
  return { target, ...attributes, isCrossDatabase: isOnDifferentDatabases(owner, target) };
}

/**
 * A polymorphic link's type (#60), the name of the Model whose table it is (a subclass's base
 * class): a polymorphic belongsTo branch's owner holds its target's, and the records of a
 * hasMany or hasOne with `as` hold their owner's.
 */
function typeOf(
  { targets, as, foreignType }: AssociationDefinition,
  owner: ModelClass,
  target: ModelClass,
): ResolvedAssociation["type"] {
  if (targets !== undefined) return { attribute: foreignType!, value: tableOwnerModelName(target) };
  if (as !== undefined) return { attribute: foreignType!, value: tableOwnerModelName(owner) };
  return undefined;
}

/** Whether the schemas `owner` and `target` are built on name two different databases. */
export function isOnDifferentDatabases(owner: ModelClass, target: ModelClass): boolean {
  const [mine, theirs] = [schemaAdapter(owner), schemaAdapter(target)];
  if (mine === undefined || theirs === undefined) return false;
  return mine.adapter !== theirs.adapter || mine.binding !== theirs.binding;
}

/** Each Model's resolved associations, worked out on first use. Derived from the class only. */
const resolved = new WeakMap<ModelClass, Map<string, ResolvedAssociation>>();

/** The association `name` of `owner`, resolved once. */
export function resolveAssociation(owner: ModelClass, name: string): ResolvedAssociation {
  readyModel(owner);
  const perModel = resolved.get(owner) ?? new Map<string, ResolvedAssociation>();
  resolved.set(owner, perModel);
  let association = perModel.get(name);
  if (association === undefined) {
    association = new ResolvedAssociation(owner, name);
    perModel.set(name, association);
  }
  return association;
}

/**
 * `relation` narrowed to the records whose `attributes` are the `ownerKeys` of a record `owners`
 * finds, with a subquery, `attribute IN (SELECT ownerKey …)`: a link no rewrite drops (#350).
 */
export function linkedToRecords<M extends Model>(
  relation: Scoped<M>,
  attributes: readonly string[],
  owners: QueryDescription,
  ownerKeys: readonly string[],
): Scoped<M> {
  if (owners.none) return relation.none();
  return relation[linkedToOwner](new LinkedTo(attributes, owners, ownerKeys));
}

/** `relation` narrowed to the records whose `attributes` hold one of `keys`, a link's keys. */
export function linkedToKeys(
  relation: Scoped<Model>,
  attributes: readonly string[],
  keys: readonly unknown[],
): Scoped<Model> {
  const [attribute, ...others] = attributes;
  if (others.length === 0) return relation.where(asStored({ [attribute!]: keys }) as never);
  const tuples = keys.filter((key): key is readonly unknown[] => Array.isArray(key));
  return relation[linkedToOwner](new AmongRows(attributes, tuples));
}
