// A record's private state: its values, changes, errors, and lifecycle flags.
import { attributeName } from "./attribute-aliases.ts";
import { type Attribute, attributeFor } from "./attribute.ts";
import { isSameCell } from "./binary-values.ts";
import type { Assignment } from "./compiler.ts";
import { Errors } from "./errors-collection.ts";
import { MissingAttribute, NoDatabase, ReadonlyAttribute, RecordDestroyed } from "./errors.ts";
import type { Executor } from "./executor.ts";
import { LoadedAssociations, type KeyAttributes } from "./loaded-associations.ts";
import { PendingAutosaves } from "./pending-autosaves.ts";
import { digestOf } from "./secure-passwords.ts";
import { generateTokens } from "./secure-tokens.ts";
import { attributeOf, initialValues, type AttributeDefinition } from "./metadata.ts";
import type { ChangeOptions, Model, ModelClass } from "./model.ts";
import { keyFrom, keyNames } from "./primary-key.ts";
import type { ValidationContexts } from "./validation-context.ts";

/** @internal The hidden slot where a Record keeps its `RecordState`. */
export const state = Symbol("state");

/** Each record's link to its database (its `RecordState`), for pinning it to one (#93). */
export function linksOf(records: Iterable<Model>): RecordState[] {
  return [...records].map((record) => record[state]);
}

/**
 * `{ attribute: [before, after] }`
 * @unnamed
 */
export type Changes = Record<string, [before: unknown, after: unknown]>;

type Lifecycle = "new" | "persisted" | "destroyed";

/** A record's saved changes before its first save. */
const noChanges: Changes = Object.freeze({});

interface RowAttribute {
  name: string;
  definition: AttributeDefinition;
  attribute: Attribute;
}

/**
 * Each Model's attributes as `loadRow` goes through them, resolved once, since it does for every row
 * (#971). They don't change once the Model is used.
 */
const rowAttributes = new WeakMap<ModelClass, readonly RowAttribute[]>();

function rowAttributesOf(model: ModelClass): readonly RowAttribute[] {
  let attributes = rowAttributes.get(model);
  if (attributes === undefined) {
    attributes = [...model.attributeDefinitions].map(([name, definition]) => ({
      name,
      definition,
      attribute: attributeFor(model, name),
    }));
    rowAttributes.set(model, attributes);
  }
  return attributes;
}

/** What `pointAt` needs of an association: its name, and what it's kept for. */
interface PointingAssociation {
  name: string;
  keyAttributes: KeyAttributes;
}

/** A value one attribute of a link takes from the other record's attribute, `from` (#592). */
export interface LinkedValue {
  attribute: string;
  value: unknown;
  from: Attribute;
}

/** A value written to one attribute of a link: another record's, or one it held, or null. */
type WrittenKey = Omit<LinkedValue, "from"> & Partial<Pick<LinkedValue, "from">>;

/**
 * Everything one Record knows about itself: its attribute values, lifecycle, the attributes
 * assigned since it was built, its Snapshot (each loaded attribute's stored form as last loaded
 * or saved), the changes its last save wrote, and the Database it belongs to.
 *
 * This is the only module that reads or writes those fields. Every rule about them (unloaded
 * attributes, undefined values, destroyed records, change detection) is enforced here.
 *
 * Most records are only read, so what a read doesn't use is made the first time it's needed: an
 * eager collection here costs every row an app loads (#970).
 */
export class RecordState {
  readonly #model: ModelClass;
  #executor: Executor | undefined;
  #lifecycle: Lifecycle = "new";
  readonly #values: Record<string, unknown> = {};
  #assigned: Set<string> | undefined;
  #snapshot: Map<string, unknown> | undefined;
  /** The row the Snapshot was loaded from: its entries for the row's cells are made on first use (#91). */
  #snapshotRow: Record<string, unknown> | undefined;
  /** A new record's initial values in stored form, which `restore` returns attributes to. */
  #initialValues: Map<string, unknown> | undefined;
  #savedChanges = noChanges;
  #errors: Errors | undefined;
  #abortReason: string | undefined;
  #associations: LoadedAssociations | undefined;
  #autosaves: PendingAutosaves | undefined;
  /** Destroyed when its owner is saved through an `autosave: true` association (#37). */
  isMarkedForDestruction = false;
  /** Whether the save being prepared sends a locked UPDATE, which sets the row's version (#357). */
  isSavingVersion = false;
  /** Marked read-only (#358): by `markReadonly()`, or loaded through a `readonly()` Relation. */
  isReadonly = false;
  /** Whether its last save created it (#351). */
  isPreviouslyNew = false;
  /** The context it's being validated in, as given, while it is (#51, #421). */
  validationContext: ValidationContexts | undefined = undefined;

  constructor(model: ModelClass) {
    this.#model = model;
  }

  /** The associations it has loaded, each kept while its key is current. */
  get associations(): LoadedAssociations {
    this.#associations ??= new LoadedAssociations((attribute) => this.#values[attribute]);
    return this.#associations;
  }

  /** The new records saving it also saves, built through or pointed at by its associations. */
  get autosaves(): PendingAutosaves {
    this.#autosaves ??= new PendingAutosaves();
    return this.#autosaves;
  }

  /** The record's validation errors, filled by the last validation run. */
  get errors(): Errors {
    this.#errors ??= new Errors({
      model: this.#model,
      // `%{value}` in a message: an attribute that isn't one, or wasn't loaded, shows as nothing.
      read: (name) => (Object.hasOwn(this.#values, name) ? this.#values[name] : null),
    });
    return this.#errors;
  }

  /** Why a callback last refused a save or destroy; cleared at the start of each run. */
  get abortReason(): string | undefined {
    return this.#abortReason;
  }

  set abortReason(reason: string | undefined) {
    this.#abortReason = reason;
  }

  // Lifecycle and Database

  /** Not yet saved: built, or created but not persisted. */
  get isNew(): boolean {
    return this.#lifecycle === "new";
  }

  /** Backed by a row: loaded, or saved successfully. */
  get isPersisted(): boolean {
    return this.#lifecycle === "persisted";
  }

  /** Deleted by this instance: a read-only snapshot of the row. */
  get isDestroyed(): boolean {
    return this.#lifecycle === "destroyed";
  }

  /** Records belong to the Database they were built or loaded through (ADR-0003). */
  belongTo(executor: Executor): void {
    this.#executor = executor;
  }

  /** The record's Database; `NoDatabase` for a record constructed directly (`new User()`). */
  get executor(): Executor {
    if (this.#executor === undefined) {
      const { name } = this.#model;
      throw new NoDatabase(
        `${name} record has no Database; build or load records through db.model(${name})`,
      );
    }
    return this.#executor;
  }

  /**
   * Refuses to use a record as a live one when it can't be: a destroyed record is a read-only
   * snapshot, and a persisted record without its primary key (from `select(...).distinct()`)
   * has no identity to write by.
   */
  requireLive(action: string): void {
    this.#requireNotDestroyed(action);
    this.requireKey(action);
  }

  /** A persisted record needs its primary key to be found by; one from `distinct()` has none, or only a part. */
  requireKey(action: string): void {
    const { name } = this.#model;
    const isLoaded = keyNames(this.#model).every((each) => this.#isInSnapshot(each));
    if (this.#lifecycle === "persisted" && !isLoaded) {
      throw new MissingAttribute(
        `${name} record has no primary key loaded (it came from select(...).distinct()); ` +
          `it can't ${action}`,
      );
    }
  }

  // Attributes

  /** Whether `name` is one of the Model's attributes and loaded: not left out of `select(...)`. */
  hasAttribute(given: string): boolean {
    const name = attributeName(this.#model, given);
    return this.#model.attributeDefinitions.has(name) && Object.hasOwn(this.#values, name);
  }

  /** An attribute's value; `MissingAttribute` if it wasn't loaded (left out of `select`). */
  read(given: string): unknown {
    const name = attributeName(this.#model, given);
    this.#requireAttribute(name);
    if (!Object.hasOwn(this.#values, name)) {
      throw new MissingAttribute(
        `${this.#model.name} record has no "${name}" loaded; it was left out of select(...)`,
      );
    }
    return this.#values[name];
  }

  /**
   * Assigns one attribute. `undefined` throws `TypeError`, because it would silently store NULL
   * (use `null` for that); a destroyed record is read-only. A secure password's assignment
   * changes its digest only to clear it.
   */
  write(given: string, value: unknown): void {
    this.#requireNotDestroyed("be changed");
    const name = attributeName(this.#model, given);
    const assigned = this.#attribute(name).assigned(value);
    this.#requireSameIfReadonly(name, assigned);
    // A secure password's `""` is ignored, and null clears its digest (#355).
    const digest = digestOf(this.#model.attributeDefinitions, name);
    if (digest !== undefined && assigned === "") return;
    if (digest !== undefined && assigned === null) {
      this.#store(digest, null);
      // Saved as cleared, so the password assigned next is a change, even the one it held.
      if (this.#lifecycle === "persisted") this.#keepInSnapshot(name, null);
    }
    this.#store(name, assigned);
  }

  /**
   * Writes a key copied from another record through `association`, cast as a condition's value
   * is (#94): an integer key into a text foreign key becomes its digits.
   */
  writeKey(name: string, value: unknown, association: string): void {
    this.writeKeys([{ attribute: name, value }], association);
  }

  /**
   * `writeKey` for each attribute of a link (#1011): all of them, or none when one is refused. A
   * value copied `from` an attribute is cast as linked from it, so a Unix time is written as its
   * integer (#592).
   */
  writeKeys(values: readonly WrittenKey[], association: string): void {
    this.#requireNotDestroyed("be changed");
    const keys = values.map(({ attribute: name, value, from }): [string, unknown] => {
      const attribute = this.#attribute(name);
      const key =
        from === undefined
          ? attribute.key(value, association)
          : attribute.keyFrom(value, from, association);
      this.#requireSameIfReadonly(name, key);
      return [name, key];
    });
    for (const [name, key] of keys) this.#store(name, key);
  }

  /**
   * Takes a value the database already holds, as stored, such as a count a counter cache changed
   * (#61): no read-only check (#358), and nothing to save.
   */
  takeStored(given: string, value: unknown): void {
    const name = attributeName(this.#model, given);
    this.#store(name, this.#attribute(name).assigned(value));
    this.commitColumns([name]);
  }

  /** Stores an attribute's already-cast value, as assigned. */
  #store(name: string, value: unknown): void {
    this.#values[name] = value;
    (this.#assigned ??= new Set()).add(name);
  }

  /** Assigns several attributes; unknown names throw `UnknownAttribute`. */
  assign(attributes: Record<string, unknown>): void {
    for (const [name, value] of Object.entries(attributes)) {
      attributeOf(this.#model, name);
      this.write(name, value);
    }
  }

  /** A new record: every attribute reads as null until assigned, and initial values are made now. */
  build(attributes: Record<string, unknown>, kept: Record<string, unknown> = {}): void {
    for (const name of this.#model.attributeDefinitions.keys()) this.#values[name] = null;
    for (const [name, value] of initialValues(this.#model)) {
      this.write(name, value);
      (this.#initialValues ??= new Map()).set(name, this.#storedForm(name));
    }
    // Cast already, and normalized or a key, so stored as they are (#354).
    for (const [name, value] of Object.entries(kept)) this.#store(name, value);
    this.assign(attributes);
    // A secure token given as null or "" is made all the same (#355).
    generateTokens(this.#model.attributeDefinitions, this, "initialize");
  }

  /**
   * Points this record at `value` through `association`, writing `links` to its foreign key and
   * keeping it loaded for its key attributes (a polymorphic belongsTo's type is written before, by
   * its `set`; #60).
   */
  pointAt(association: PointingAssociation, links: readonly WrittenKey[], value: unknown): void {
    const { name, keyAttributes } = association;
    this.writeKeys(links, name);
    // After the write, so the association is loaded for the key as the foreign key stores it.
    this.associations.set(name, keyAttributes, value);
  }

  /** Forgets an association: what's loaded and its autosaves (`reloadAssociation`). */
  resetAssociation(name: string): void {
    this.associations.clear(name);
    this.autosaves.clear(name);
  }

  /** Forgets every association, loaded and autosaved (`reload()`). */
  clearAssociations(): void {
    this.#associations?.clearAll();
    this.#autosaves?.clearAll();
  }

  /**
   * Loads a D1 row; the record becomes persisted and clean. Its virtual attributes, which no row
   * holds, start at their defaults, on a load or `reload` (#356); an insert's re-read
   * row keeps the values it was saved with (`keepVirtual`).
   */
  loadRow(row: Record<string, unknown>, { keepVirtual = false } = {}): void {
    let loadedCount = 0;
    for (const { name, definition, attribute } of rowAttributesOf(this.#model)) {
      if (definition.virtual === true) {
        if (!keepVirtual) this.#values[name] = this.#virtualDefault(name, definition);
        continue;
      }
      const cell = row[definition.column];
      if (cell === undefined && !(definition.column in row)) continue;
      this.#values[name] = attribute.read(cell);
      loadedCount++;
    }
    this.#markSaved(row, loadedCount);
  }

  /** A virtual attribute's value on a loaded record: its default, cast and normalized, or null (#356). */
  #virtualDefault(name: string, definition: AttributeDefinition): unknown {
    return definition.default === undefined
      ? null
      : this.#attribute(name).assigned(definition.default());
  }

  /** The loaded attributes as a plain object (the record's own values, not copies). */
  attributes(): Record<string, unknown> {
    return { ...this.#values };
  }

  // Changes

  /**
   * A new record's assigned attributes that differ from their initial values (a declared default
   * or generated id, else null), so its changes run from its defaults (#41); or a persisted
   * one's that differ from the Snapshot. Both compare stored forms.
   */
  changedNames(): string[] {
    if (this.#lifecycle === "new") {
      return [...(this.#assigned ?? [])].filter(
        (name) => !isSameCell(this.#storedForm(name), this.#initialOf(name)),
      );
    }
    return Object.keys(this.#values).filter(
      (name) =>
        !this.#isInSnapshot(name) || !isSameCell(this.#snapshotOf(name), this.#storedForm(name)),
    );
  }

  /** `{ attribute: [before, after] }`; both are copies, never the record's own objects. */
  changes(): Changes {
    return Object.fromEntries(
      this.changedNames().map((name) => [name, [this.#valueBefore(name), this.#copyOf(name)]]),
    );
  }

  /** `changes()`, with `undefined` before an attribute the record never loaded (a partial record's). */
  changesSinceLoad(): Changes {
    return Object.fromEntries(
      Object.entries(this.changes()).map(([name, [before, after]]) => [
        name,
        [this.#isInSnapshot(name) ? before : undefined, after],
      ]),
    );
  }

  /** The changes the last successful save wrote (copies). */
  savedChanges(): Changes {
    return { ...this.#savedChanges };
  }

  /**
   * An attribute's value as last loaded or saved (a copy). A new record's is its initial
   * value (a default or generated id), or null, which `attributeWas` returns.
   */
  valueInDatabase(given: string): unknown {
    const name = attributeName(this.#model, given);
    this.read(name);
    return this.#valueBefore(name);
  }

  /**
   * A saved record's attribute as its row holds it, for finding what belongs to the row (#1020).
   * One never loaded throws `MissingAttribute`, though it may have been assigned since: its saved
   * value isn't known. Read from the loaded row where it can be, so a custom type isn't asked to
   * store a value it may no longer take.
   */
  savedValue(given: string): unknown {
    const name = attributeName(this.#model, given);
    if (!this.#isInSnapshot(name)) {
      throw new MissingAttribute(
        `${this.#model.name} record's saved "${name}" isn't loaded; it was left out of select(...)`,
      );
    }
    if (this.#snapshot?.has(name)) return this.#snapshotValue(name);
    return this.#attribute(name).read(this.#snapshotRow![this.#definition(name).column]);
  }

  /**
   * Whether the attribute has an unsaved change, optionally `from` and `to` given values
   * (compared as stored, so dates by time and json by content).
   */
  isAttributeChanged(given: string, options: ChangeOptions = {}): boolean {
    const name = attributeName(this.#model, given);
    this.read(name);
    if (!this.changedNames().includes(name)) return false;
    return this.#isMatching(name, this.valueInDatabase(name), this.#values[name], options);
  }

  /** The last save's change to the attribute, or an alias's, `[before, after]`, if it changed it. */
  savedChangeOf(given: string): readonly [unknown, unknown] | undefined {
    const name = attributeName(this.#model, given);
    this.read(name);
    return this.#savedChanges[name];
  }

  /** Whether the last save changed the attribute, optionally `from` and `to` given values. */
  hasSavedChangeTo(given: string, options: ChangeOptions = {}): boolean {
    const name = attributeName(this.#model, given);
    this.read(name);
    const change = this.#savedChanges[name];
    return change !== undefined && this.#isMatching(name, change[0], change[1], options);
  }

  /** Puts unsaved changes back: to the Snapshot, or to a new record's initial values (or null). */
  restore(given: readonly string[] = this.changedNames()): void {
    this.#requireNotDestroyed("be changed");
    for (const name of given.map((each) => attributeName(this.#model, each))) {
      const attribute = this.#attribute(name);
      if (this.#lifecycle !== "new") {
        if (this.#isInSnapshot(name)) this.#values[name] = this.#snapshotValue(name);
      } else if (this.#initialValues?.has(name)) {
        this.#values[name] = attribute.readStored(this.#initialValues.get(name));
      } else {
        this.#values[name] = null;
        this.#assigned?.delete(name);
      }
    }
  }

  #isMatching(name: string, before: unknown, after: unknown, options: ChangeOptions): boolean {
    const isSame = (a: unknown, b: unknown) => this.#attribute(name).isSame(a, b);
    return (
      (!("from" in options) || isSame(options.from, before)) &&
      (!("to" in options) || isSame(options.to, after))
    );
  }

  // Writes

  /** The attributes an insert writes: the assigned ones, so column defaults apply to the rest. */
  insertAssignments(): Assignment[] {
    return this.#assignmentsOf([...(this.#assigned ?? [])]);
  }

  /** The attributes an update writes: the changed ones. */
  updateAssignments(): Assignment[] {
    return this.#assignmentsOf(this.changedNames());
  }

  /** The primary key as stored in D1: the row's key before any unsaved change to it. */
  get storedKey(): unknown {
    return keyFrom(this.#model, (name) => this.#snapshotOf(name));
  }

  /** The primary key as it's stored once the record is saved, any unsaved change to it included. */
  get keyToStore(): unknown {
    return keyFrom(this.#model, (name) => this.#attribute(name).store(this.read(name)));
  }

  /** The stored primary key as a JavaScript value, e.g. to find the row again. */
  get storedKeyValue(): unknown {
    return keyFrom(this.#model, (name) => this.#attribute(name).readStored(this.#snapshotOf(name)));
  }

  /**
   * After an insert: load what D1 stored. `savedChanges` is the changes the insert wrote, and
   * what the write or the database filled in (a generated key, timestamps, a column default),
   * each from its value before: a declared default the record kept isn't one (#41).
   */
  commitInsert(row: Record<string, unknown> | undefined): void {
    const written = new Set(this.changedNames());
    // Each attribute before the insert: its value before any change, and as stored, for the ones
    // not written, which are compared below.
    const before = Object.keys(this.#values).map((name) => ({
      name,
      stored: written.has(name) ? undefined : this.#storedForm(name),
      value: this.#valueBefore(name),
    }));
    if (row === undefined) {
      this.#settle();
      this.#markSaved();
    } else {
      this.loadRow(row, { keepVirtual: true });
    }
    this.#savedChanges = Object.fromEntries(
      before
        .filter(
          ({ name, stored }) => written.has(name) || !isSameCell(this.#storedForm(name), stored),
        )
        .map(({ name, value }) => [name, [value, this.#copyOf(name)]]),
    );
    this.isPreviouslyNew = true;
  }

  /**
   * After an update: apply values the write added (timestamps), then record the save. Every
   * attribute holds what was stored (a `unixSeconds` Date has no milliseconds, a `json` NaN is
   * null), as an insert's re-read row gives (#73, #163), including one assigned a value equal
   * as stored, which wasn't a change.
   */
  commitUpdate(added: readonly Assignment[]): void {
    for (const [name, value] of added) this.#values[name] = value;
    this.#settle();
    this.#savedChanges = this.changes();
    this.#markSaved();
    this.isPreviouslyNew = false;
  }

  /**
   * After a write straight to the row (`updateColumns`, #351): these attributes hold what was
   * stored, or what `row` returned for them, and have no unsaved change. The rest, and
   * `savedChanges`, are as they were.
   */
  commitColumns(given: readonly string[], row: Record<string, unknown> = {}): void {
    for (const name of given.map((each) => attributeName(this.#model, each))) {
      const { column } = this.#definition(name);
      const attribute = this.#attribute(name);
      this.#values[name] = column in row ? attribute.read(row[column]) : this.#copyOf(name);
      this.#keepInSnapshot(name, this.#storedForm(name));
    }
  }

  /**
   * The row's cells for `attributes` as it was loaded, or undefined when one wasn't loaded or may
   * have been written since (#651).
   */
  loadedCells(attributes: readonly Attribute[]): Record<string, unknown> | undefined {
    const isLoaded = attributes.every(
      ({ name }) => !this.#snapshot?.has(name) && this.#isInRow(name),
    );
    return isLoaded ? this.#snapshotRow : undefined;
  }

  /** After `attribute`'s cell was encrypted again (#651): the loaded row holds it, its value unchanged. */
  replaceCell({ name, column }: Attribute, cell: unknown): void {
    if (this.#isInRow(name)) this.#snapshotRow = { ...this.#snapshotRow, [column]: cell };
  }

  /**
   * After a touch (#50): as `commitColumns`, and `savedChanges` holds only the touched
   * attributes' changes. The record's other changes stay unsaved.
   */
  commitTouch(given: readonly string[]): void {
    const names = given.map((each) => attributeName(this.#model, each));
    const changes = this.changes();
    this.commitColumns(names);
    this.#savedChanges = Object.fromEntries(
      names.filter((name) => Object.hasOwn(changes, name)).map((name) => [name, changes[name]!]),
    );
  }

  /** A save with nothing to write: nothing changes but `savedChanges`. */
  commitClean(): void {
    this.#savedChanges = {};
    this.isPreviouslyNew = false;
  }

  markDestroyed(): void {
    this.#lifecycle = "destroyed";
    this.isPreviouslyNew = false;
  }

  // Internals

  /** A destroyed record is a read-only snapshot. (A keyless record may change in memory.) */
  #requireNotDestroyed(action: string): void {
    if (this.#lifecycle === "destroyed") {
      throw new RecordDestroyed(`${this.#model.name} record was destroyed; it can't ${action}`);
    }
  }

  /**
   * A persisted record's read-only attribute takes only the value it holds, cast and normalized
   * (#358), so a form can post it back unchanged.
   */
  #requireSameIfReadonly(name: string, assigned: unknown): void {
    if (this.#definition(name).readonly !== true || this.#lifecycle !== "persisted") return;
    const before = this.#isInSnapshot(name) ? this.#snapshotValue(name) : undefined;
    if (before !== undefined && this.#attribute(name).isSame(before, assigned)) return;
    throw new ReadonlyAttribute(this.#model.name, name);
  }

  /** An unknown name is UnknownAttribute, even one every object inherits (`constructor`, #84). */
  #requireAttribute(name: string): void {
    this.#definition(name);
  }

  #definition(name: string): AttributeDefinition {
    return attributeOf(this.#model, name);
  }

  /** The resolved attribute, so a refusal names the Model and attribute. */
  #attribute(name: string): Attribute {
    return attributeFor(this.#model, name);
  }

  /** A new record's initial value as stored: its declared default or generated id, else null. */
  #initialOf(name: string): unknown {
    return this.#initialValues?.has(name)
      ? this.#initialValues.get(name)
      : this.#attribute(name).write(null);
  }

  /** The value before the unsaved change: as last loaded or saved, or a new record's initial one. */
  #valueBefore(name: string): unknown {
    if (this.#isInSnapshot(name)) return this.#snapshotValue(name);
    return this.#attribute(name).readStored(this.#initialOf(name));
  }

  /** An attribute's current value in its stored form, for comparing with the Snapshot. */
  #storedForm(name: string): unknown {
    return this.#attribute(name).write(this.#values[name]);
  }

  /** A copy of an attribute's current value, read back from its stored form. */
  #copyOf(name: string): unknown {
    return this.#attribute(name).copy(this.#values[name]);
  }

  /** Every loaded attribute becomes what D1 holds for it: its value, written and read back. */
  #settle(): void {
    for (const name of Object.keys(this.#values)) this.#values[name] = this.#copyOf(name);
  }

  /** The columns among `names` and their values: a virtual attribute has no column (#356). */
  #assignmentsOf(names: readonly string[]): Assignment[] {
    return names
      .filter((name) => this.#definition(name).virtual !== true)
      .map((name): Assignment => [name, this.#values[name]]);
  }

  /**
   * The current values become the Snapshot: persisted and clean. After a load, the entries for
   * `row`'s cells (`loadedCount` of the values) are made only when first used, so a record that's
   * only read never writes them (#91).
   */
  #markSaved(row?: Record<string, unknown>, loadedCount = 0): void {
    this.#snapshot?.clear();
    this.#snapshotRow = row;
    const names = Object.keys(this.#values);
    // Values the row didn't hold (none, unless a column is missing from it) are stored now.
    if (names.length !== loadedCount) {
      for (const name of names) {
        if (!this.#isInRow(name)) this.#keepInSnapshot(name, this.#storedForm(name));
      }
    }
    this.#lifecycle = "persisted";
    this.#assigned?.clear();
  }

  /** Whether the Snapshot has `name`: it was loaded or saved. */
  #isInSnapshot(name: string): boolean {
    return this.#snapshot?.has(name) || this.#isInRow(name);
  }

  #keepInSnapshot(name: string, stored: unknown): void {
    (this.#snapshot ??= new Map()).set(name, stored);
  }

  /** `name`'s Snapshot entry, its stored form, made from the loaded row's cell on first use. */
  #snapshotOf(name: string): unknown {
    if (this.#snapshot?.has(name) || !this.#isInRow(name)) return this.#snapshot?.get(name);
    const attribute = this.#attribute(name);
    // #isInRow said the row is held and has the cell.
    const stored = attribute.write(
      attribute.read(this.#snapshotRow![this.#definition(name).column]),
    );
    this.#keepInSnapshot(name, stored);
    return stored;
  }

  /** `name`'s value as loaded or saved: a fresh copy, read back from its Snapshot entry. */
  #snapshotValue(name: string): unknown {
    return this.#attribute(name).readStored(this.#snapshotOf(name));
  }

  /** Whether the row the Snapshot was loaded from has a cell for `name`. */
  #isInRow(name: string): boolean {
    const { column, virtual } = this.#definition(name);
    return this.#snapshotRow !== undefined && virtual !== true && column in this.#snapshotRow;
  }
}
