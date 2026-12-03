/** Exports the runtime-neutral part of the Zotero reader: the type mapping, the RDF export reader and the annotation conversion. */
export * from "./zoteroTypes.js";
export { convertZoteroAnnotations, deriveSidecarBox, mapZoteroColor, readPageGeometry, type PageGeometry } from "./annotations.js";
export { readZoteroRdfLibrary } from "./rdfReader.js";
