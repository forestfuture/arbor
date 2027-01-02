// What a join record's two links share (#1011): an attribute in both its owner's key and its record's, as a line item's shop is its order's and its product's, which must hold one value for both.
import { attributeFor } from "./attribute.ts";
import { RecordNotSaved } from "./errors.ts";
import type { Model } from "./model.ts";
import type { LinkedValue } from "./record-state.ts";
import type { Hops, ResolvedAssociation } from "./resolved-association.ts";

/** An owner's record, as a through association links them by a join record. */
interface JoinLink {
  owner: Model;
  association: ResolvedAssociation;
  record: Model;
}

/** A join record's links by the association of its own each was made through, its `source`. */
type JoinLinks = ReadonlyMap<string, JoinLink>;

/** The join records through associations have linked and not saved yet, each with its links. */
const linked = new WeakMap<Model, JoinLinks>();

/**
 * Remembers that `join` links `record` to its owner, so its save can check they still share a
 * value: either may be given another before then, by a change or by a callback. Called once `join`
 * points at it.
 */
export function rememberLink(join: Model, link: JoinLink): void {
  const { name } = link.association.hops!.source;
  linked.set(join, new Map(linked.get(join)).set(name, link));
}

/** Forgets the link `join`'s own association `name` made: it's being pointed at another, or none. */
export function forgetLink(join: Model, name: string): void {
  const links = linked.get(join);
  if (links === undefined) return;
  linked.set(join, new Map([...links].filter(([each]) => each !== name)));
}

/**
 * Forgets every link of `join`, once it's saved. From then on it's saved as any record is,
 * whatever its owner or its records become.
 */
export function forgetLinks(join: Model): void {
  linked.delete(join);
}

/** What puts `join`'s links back as they are now, for a link that's undone. */
export function undoLinking(join: Model): () => void {
  const links = linked.get(join);
  return () => {
    if (links === undefined) linked.delete(join);
    else linked.set(join, links);
  };
}

/**
 * Throws `RecordNotSaved` when `record` and `owner` both have a value for an attribute they'd share,
 * and not the same one, before anything changes. A value either doesn't have yet passes: it may
 * still be given one, by the app, by a record it points at, or by the database.
 */
export function requireSharedWhenLinked(link: JoinLink): void {
  const shared = sharedLinks(link).find(
    ({ owners, records }) => owners !== null && records !== null && owners !== records,
  );
  if (shared !== undefined) throw refusal(link, shared);
}

/** `requireSharedWhenLinked` for each link of `join`, asked again before its save writes anything. */
export function requireSharedBeforeSave(join: Model): void {
  for (const link of linked.get(join)?.values() ?? []) requireSharedWhenLinked(link);
}

/**
 * Throws `RecordNotSaved` when a record `join` links has another value than its owner for an
 * attribute they share, or none: asked just before `join` is written, when both have all they'll
 * be given.
 */
export function requireSharedWhenWritten(join: Model): void {
  for (const link of linked.get(join)?.values() ?? []) {
    const shared = sharedLinks(link).find(({ owners, records }) => owners !== records);
    if (shared !== undefined) throw refusal(link, shared);
  }
}

/** One attribute of a join record both its links write: what each gives it, as it would store it. */
interface SharedLink {
  attribute: string;
  owners: unknown;
  records: unknown;
}

/** The attributes of the join record that both its owner's key and its record's are written to. */
function sharedLinks({ owner, association, record }: JoinLink): SharedLink[] {
  const { via, source } = association.hops!;
  const names = via.targetAttributes.filter((name) => source.ownerAttributes.includes(name));
  if (names.length === 0) return [];
  const owners = via.linksFrom(owner);
  const records = source.linksTo(record);
  const heldOf = (links: readonly LinkedValue[], name: string) =>
    heldBy(
      association.hops!,
      links.find(({ attribute }) => attribute === name)!,
    );
  return names.map((name) => ({
    attribute: name,
    owners: heldOf(owners, name),
    records: heldOf(records, name),
  }));
}

/** A link's value as the join record stores it, so two that are stored alike are the same. */
function heldBy({ via }: Hops, { attribute: name, value, from }: LinkedValue): unknown {
  const attribute = attributeFor(via.target, name);
  return attribute.lookupKey(attribute.keyFrom(value, from, via.name));
}

/** Why `link` is refused, naming the attribute and where each side's value comes from. */
function refusal({ association }: JoinLink, { attribute }: SharedLink): RecordNotSaved {
  const { via, source } = association.hops!;
  const ownersName = via.ownerAttributes[via.targetAttributes.indexOf(attribute)]!;
  const recordsName = source.targetAttributes[source.ownerAttributes.indexOf(attribute)]!;
  const target = source.target.name;
  const owner = association.owner.name;
  return new RecordNotSaved(
    `${association.label} can't link this ${target}: both link to ${via.target.name}.${attribute}, and the ${target}'s ${recordsName} isn't the ${owner}'s ${ownersName}`,
  );
}
