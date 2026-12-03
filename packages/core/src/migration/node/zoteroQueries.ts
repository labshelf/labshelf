/** The read-only queries over a Zotero database (userdata schema 121 and up): the personal library, trash excluded. */
import type { DatabaseSync } from "node:sqlite";

type Connection = Pick<DatabaseSync, "prepare">;

/** Items of the personal library that are not in the trash. */
const LIVE = "i.libraryID = 1 AND i.itemID NOT IN (SELECT itemID FROM deletedItems)";

export interface CollectionRow { key: string; name: string; parentKey: string | null }
export interface ItemRow { itemID: number; key: string; typeName: string; dateAdded: string }
export interface FieldRow { itemID: number; fieldName: string; value: string }
export interface CreatorRow { itemID: number; creatorType: string; firstName: string | null; lastName: string | null; fieldMode: number }
export interface TagRow { itemID: number; name: string; type: number }
export interface CollectionItemRow { itemID: number; collectionKey: string }
export interface NoteRow { parentItemID: number; note: string; dateAdded: string }
export interface AttachmentRow { itemID: number; parentItemID: number; key: string; linkMode: number; contentType: string | null; path: string | null }
export interface AnnotationRow { parentItemID: number; key: string; type: number; text: string | null; comment: string | null; color: string | null; position: string; dateAdded: string; dateModified: string }

function select<Row>(db: Connection, sql: string): Row[] {
  return db.prepare(sql).all() as unknown as Row[];
}

/** @returns the userdata schema version, or undefined when the database has none. */
export function readSchemaVersion(db: Connection): number | undefined {
  return select<{ version: number }>(db, "SELECT version FROM version WHERE schema = 'userdata'")[0]?.version;
}

/** @returns the collections of the personal library, ordered by name. */
export function readCollections(db: Connection): CollectionRow[] {
  return select(db, "SELECT i.key AS key, i.collectionName AS name, p.key AS parentKey FROM collections i LEFT JOIN collections p ON p.collectionID = i.parentCollectionID WHERE i.libraryID = 1 ORDER BY i.collectionName, i.key");
}

/** @returns the top-level items: every item that is not a note, an attachment or an annotation. */
export function readTopItems(db: Connection): ItemRow[] {
  return select(db, `SELECT i.itemID, i.key, t.typeName, i.dateAdded FROM items i JOIN itemTypes t ON t.itemTypeID = i.itemTypeID WHERE ${LIVE} AND t.typeName NOT IN ('note', 'attachment', 'annotation') ORDER BY i.itemID`);
}

/** @returns every field value of every item. */
export function readFields(db: Connection): FieldRow[] {
  return select(db, "SELECT d.itemID, f.fieldName, v.value FROM itemData d JOIN fieldsCombined f ON f.fieldID = d.fieldID JOIN itemDataValues v ON v.valueID = d.valueID");
}

/** @returns the creators of every item, in the order Zotero shows them. */
export function readCreators(db: Connection): CreatorRow[] {
  return select(db, "SELECT ic.itemID, ct.creatorType, c.firstName, c.lastName, c.fieldMode FROM itemCreators ic JOIN creators c ON c.creatorID = ic.creatorID JOIN creatorTypes ct ON ct.creatorTypeID = ic.creatorTypeID ORDER BY ic.itemID, ic.orderIndex");
}

/** @returns the tags of every item with their type (0 manual, 1 automatic). */
export function readTags(db: Connection): TagRow[] {
  return select(db, "SELECT it.itemID, g.name, it.type FROM itemTags it JOIN tags g ON g.tagID = it.tagID ORDER BY it.itemID, g.name");
}

/** @returns which collections of the personal library each item is in. */
export function readCollectionItems(db: Connection): CollectionItemRow[] {
  return select(db, "SELECT ci.itemID, i.key AS collectionKey FROM collectionItems ci JOIN collections i ON i.collectionID = ci.collectionID WHERE i.libraryID = 1 ORDER BY i.collectionName, i.key");
}

/** @returns the notes that belong to an item. */
export function readChildNotes(db: Connection): NoteRow[] {
  return select(db, `SELECT n.parentItemID, n.note, i.dateAdded FROM itemNotes n JOIN items i ON i.itemID = n.itemID WHERE ${LIVE} AND n.parentItemID IS NOT NULL ORDER BY n.itemID`);
}

/** @returns how many notes belong to no item. */
export function countStandaloneNotes(db: Connection): number {
  return select<{ total: number }>(db, `SELECT COUNT(*) AS total FROM itemNotes n JOIN items i ON i.itemID = n.itemID WHERE ${LIVE} AND n.parentItemID IS NULL`)[0]?.total ?? 0;
}

/** @returns the attachments that belong to an item. */
export function readAttachments(db: Connection): AttachmentRow[] {
  return select(db, `SELECT a.itemID, a.parentItemID, i.key, a.linkMode, a.contentType, a.path FROM itemAttachments a JOIN items i ON i.itemID = a.itemID WHERE ${LIVE} AND a.parentItemID IS NOT NULL ORDER BY a.itemID`);
}

/** @returns the annotations stored in the database; those read from the PDF itself (isExternal) are left out. */
export function readAnnotations(db: Connection): AnnotationRow[] {
  return select(db, `SELECT a.parentItemID, i.key, a.type, a.text, a.comment, a.color, a.position, i.dateAdded, i.dateModified FROM itemAnnotations a JOIN items i ON i.itemID = a.itemID WHERE ${LIVE} AND a.isExternal = 0 ORDER BY a.parentItemID, a.sortIndex, a.itemID`);
}
