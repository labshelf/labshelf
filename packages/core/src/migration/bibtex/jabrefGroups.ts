/** Reads JabRef's group tree from the `@comment{jabref-meta: groupstree:` and `grouping:` comments into collections and the collections each entry belongs to. */

import type { MigrationCollection } from "../model.js";

const GROUPS_COMMENT = /@comment\s*\{\s*jabref-meta:\s*(groupstree|grouping):/gi;
const COLLECTION_KINDS = new Set(["ExplicitGroup", "StaticGroup"]);

interface GroupLine { level: number; kind: string; name: string; keys: string[] }

// A line's fields are separated by `\;` (or a bare `;`); `\\` is a literal backslash.
function splitFields(text: string): string[] {
  const fields: string[] = [];
  let current = "";
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === "\\" && text[i + 1] === ";") { fields.push(current); current = ""; i += 1; }
    else if (char === "\\" && text[i + 1] === "\\") { current += "\\"; i += 1; }
    else if (char === ";") { fields.push(current); current = ""; }
    else { current += char; }
  }
  fields.push(current);
  return fields;
}

function parseLine(line: string): GroupLine | undefined {
  const head = /^\s*(\d+)\s+([A-Za-z]+):(.*)$/.exec(line);
  if (!head) { return undefined; }
  const [name = "", , ...keys] = splitFields(head[3]!);
  return { level: Number(head[1]), kind: head[2]!, name: name.trim(), keys: keys.map((key) => key.trim()).filter((key) => key !== "") };
}

// The comment bodies in the text, in order: from after the marker to the closing `}` on its own line, or to the first `}`.
function readCommentBodies(text: string): Array<{ type: string; lines: string[] }> {
  const bodies: Array<{ type: string; lines: string[] }> = [];
  for (const match of text.matchAll(GROUPS_COMMENT)) {
    const from = match.index + match[0].length;
    const rest = text.slice(from);
    const closing = /\n\s*\}/.exec(rest);
    const end = closing ? closing.index : rest.indexOf("}") < 0 ? rest.length : rest.indexOf("}");
    bodies.push({ type: match[1]!.toLowerCase(), lines: rest.slice(0, end).split(/\r?\n/) });
  }
  return bodies;
}

/**
 * @returns the collection tree of the JabRef groups in `text` and, per entry key, its collection keys in tree order. Keys of a
 * `groupstree` comment list the members; otherwise (and in addition) an entry's `groups` field names them, split on commas.
 */
export function readJabrefGroups(
  text: string, entries: ReadonlyArray<{ key: string; groups?: string | undefined }>,
): { collections: MigrationCollection[]; membership: Map<string, string[]> } {
  const collections: MigrationCollection[] = [];
  const membership = new Map<string, string[]>();
  const bodies = readCommentBodies(text);
  const body = bodies.find((candidate) => candidate.type === "groupstree") ?? bodies.find((candidate) => candidate.type === "grouping");
  if (!body) { return { collections, membership }; }

  // `parents[n]` is the last collection of level n; `skipBelow` is the level of a skipped group whose subtree is skipped too.
  const parents: Array<MigrationCollection | undefined> = [];
  let skipBelow: number | undefined;
  const order: string[] = [];
  const byName = new Map<string, string>();
  const keyed = new Map<string, Set<string>>();
  for (const line of body.lines) {
    const group = parseLine(line);
    if (!group || group.level === 0) { continue; }
    if (skipBelow !== undefined && group.level > skipBelow) { continue; }
    skipBelow = undefined;
    const parent = group.level === 1 ? undefined : parents[group.level - 1];
    if (!COLLECTION_KINDS.has(group.kind) || (group.level > 1 && !parent) || group.name === "") {
      skipBelow = group.level;
      parents.length = group.level;
      continue;
    }
    const siblings = parent ? parent.children : collections;
    const path = parent ? `${parent.key}/${group.name}` : group.name;
    let key = path;
    for (let n = 2; siblings.some((sibling) => sibling.key === key); n++) { key = `${path}#${n}`; }
    const collection: MigrationCollection = { key, name: group.name, children: [] };
    siblings.push(collection);
    parents.length = group.level;
    parents[group.level] = collection;
    order.push(key);
    if (!byName.has(group.name)) { byName.set(group.name, key); }
    for (const entryKey of group.keys) { (keyed.get(entryKey) ?? keyed.set(entryKey, new Set()).get(entryKey)!).add(key); }
  }

  for (const entry of entries) {
    const found = new Set(keyed.get(entry.key));
    for (const name of (entry.groups ?? "").split(",")) {
      const key = byName.get(name.trim());
      if (key !== undefined) { found.add(key); }
    }
    const inTreeOrder = order.filter((key) => found.has(key));
    if (inTreeOrder.length > 0) { membership.set(entry.key, inTreeOrder); }
  }
  return { collections, membership };
}
