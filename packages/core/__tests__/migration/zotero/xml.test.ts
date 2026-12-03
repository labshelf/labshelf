/** Verifies parseXml, the small runtime-neutral XML parser behind the Zotero RDF reader. */
import { parseXml, type XmlElement } from "../../../src/migration/zotero/xml";

const elementsOf = (element: XmlElement): XmlElement[] => element.children.filter((child): child is XmlElement => typeof child !== "string");
const textOf = (element: XmlElement): string => element.children.filter((child): child is string => typeof child === "string").join("");

const RDF_DOC = `<?xml version="1.0" encoding="UTF-8"?>
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <!-- a comment that is skipped -->
  <bib:Article rdf:about='#item_1'>
    <dc:title>Cats &amp; dogs</dc:title>
    <z:itemType>journalArticle</z:itemType>
  </bib:Article>
</rdf:RDF>`;

describe("parseXml", () => {
  it("3.2a returns the root element with its prefixed name and namespace attributes", () => {
    const root = parseXml(RDF_DOC);

    expect(root.name).toBe("rdf:RDF");
    expect(root.attributes["xmlns:rdf"]).toBe("http://www.w3.org/1999/02/22-rdf-syntax-ns#");
    expect(root.attributes["xmlns:dc"]).toBe("http://purl.org/dc/elements/1.1/");
  });

  it("3.2a skips the XML declaration and comments and keeps prefixes in child names", () => {
    const root = parseXml(RDF_DOC);

    const children = elementsOf(root);

    expect(children.map((child) => child.name)).toEqual(["bib:Article"]);
    expect(elementsOf(children[0]!).map((child) => child.name)).toEqual(["dc:title", "z:itemType"]);
  });

  it("3.2a reads single-quoted and double-quoted attribute values", () => {
    const root = parseXml(`<a one='x y' two="z w"/>`);

    expect(root.attributes).toEqual({ one: "x y", two: "z w" });
    expect(root.children).toEqual([]);
  });

  it("3.2a reads attributes of a nested element", () => {
    const article = elementsOf(parseXml(RDF_DOC))[0]!;

    expect(article.attributes["rdf:about"]).toBe("#item_1");
  });

  it("3.2a decodes the five XML entities in text", () => {
    const root = parseXml("<t>&lt;b&gt; &amp; &quot;q&quot; &apos;s&apos;</t>");

    expect(textOf(root)).toBe(`<b> & "q" 's'`);
  });

  it("3.2a decodes decimal and hexadecimal numeric references", () => {
    const root = parseXml("<t>&#65;&#x42;&#233;</t>");

    expect(textOf(root)).toBe("ABé");
  });

  it("3.2a reads CDATA as literal text without decoding entities or reading tags", () => {
    const root = parseXml("<t><![CDATA[<p>1 &amp; 2</p>]]></t>");

    expect(elementsOf(root)).toEqual([]);
    expect(textOf(root)).toBe("<p>1 &amp; 2</p>");
  });

  it("3.2a skips processing instructions inside elements", () => {
    const root = parseXml("<t>a<?php echo 1 ?>b</t>");

    expect(textOf(root)).toBe("ab");
  });

  it("3.2a nests elements and keeps their order", () => {
    const root = parseXml("<a><b><c/></b><d/></a>");

    const [b, d] = elementsOf(root);

    expect(b!.name).toBe("b");
    expect(elementsOf(b!).map((child) => child.name)).toEqual(["c"]);
    expect(d!.name).toBe("d");
  });

  it("3.2a throws 'Not an RDF file' for text that is not XML", () => {
    expect(() => parseXml("this is plainly not xml")).toThrow("Not an RDF file");
  });
});
