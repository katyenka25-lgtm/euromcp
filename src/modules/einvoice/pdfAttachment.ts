import { PDFDocument, PDFName, PDFDict, PDFArray, PDFRawStream, PDFHexString, PDFString, decodePDFRawStream, AFRelationship } from "pdf-lib";

export const FACTURX_FILENAME = "factur-x.xml";

const xesc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** PDF/A-3 + Factur-X extension XMP metadata. */
export function buildXmp(invoiceNumber: string, seller: string, locale: string): string {
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  return [
    '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>',
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
    ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '  <rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/">',
    '   <pdfaid:part>3</pdfaid:part>',
    '   <pdfaid:conformance>B</pdfaid:conformance>',
    '  </rdf:Description>',
    '  <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">',
    '   <dc:title><rdf:Alt><rdf:li xml:lang="x-default">' + xesc("Invoice " + invoiceNumber) + '</rdf:li></rdf:Alt></dc:title>',
    '   <dc:creator><rdf:Seq><rdf:li>' + xesc(seller) + '</rdf:li></rdf:Seq></dc:creator>',
    '   <dc:language><rdf:Bag><rdf:li>' + xesc(locale) + '</rdf:li></rdf:Bag></dc:language>',
    '  </rdf:Description>',
    '  <rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">',
    '   <pdf:Producer>EuroMCP (pdf-lib)</pdf:Producer>',
    '  </rdf:Description>',
    '  <rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/">',
    '   <xmp:CreatorTool>EuroMCP</xmp:CreatorTool>',
    '   <xmp:CreateDate>' + now + '</xmp:CreateDate>',
    '   <xmp:ModifyDate>' + now + '</xmp:ModifyDate>',
    '  </rdf:Description>',
    '  <rdf:Description rdf:about="" xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/" xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#">',
    '   <pdfaExtension:schemas>',
    '    <rdf:Bag>',
    '     <rdf:li rdf:parseType="Resource">',
    '      <pdfaSchema:schema>Factur-X PDFA Extension Schema</pdfaSchema:schema>',
    '      <pdfaSchema:namespaceURI>urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#</pdfaSchema:namespaceURI>',
    '      <pdfaSchema:prefix>fx</pdfaSchema:prefix>',
    '      <pdfaSchema:property>',
    '       <rdf:Seq>',
    '        <rdf:li rdf:parseType="Resource"><pdfaProperty:name>DocumentFileName</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>name of the embedded XML invoice file</pdfaProperty:description></rdf:li>',
    '        <rdf:li rdf:parseType="Resource"><pdfaProperty:name>DocumentType</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>INVOICE</pdfaProperty:description></rdf:li>',
    '        <rdf:li rdf:parseType="Resource"><pdfaProperty:name>Version</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>version of the XML invoice</pdfaProperty:description></rdf:li>',
    '        <rdf:li rdf:parseType="Resource"><pdfaProperty:name>ConformanceLevel</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>conformance level of the XML invoice</pdfaProperty:description></rdf:li>',
    '       </rdf:Seq>',
    '      </pdfaSchema:property>',
    '     </rdf:li>',
    '    </rdf:Bag>',
    '   </pdfaExtension:schemas>',
    '  </rdf:Description>',
    '  <rdf:Description rdf:about="" xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#">',
    '   <fx:DocumentType>INVOICE</fx:DocumentType>',
    '   <fx:DocumentFileName>' + FACTURX_FILENAME + '</fx:DocumentFileName>',
    '   <fx:Version>1.0</fx:Version>',
    '   <fx:ConformanceLevel>EN 16931</fx:ConformanceLevel>',
    '  </rdf:Description>',
    ' </rdf:RDF>',
    '</x:xmpmeta>',
    '<?xpacket end="w"?>',
  ].join("\n");
}

/** Embed factur-x.xml into an existing PDF and add PDF/A-3 XMP metadata. */
export async function embedFacturX(pdfBytes: Uint8Array, xml: string, meta: { invoiceNumber: string; seller: string; locale: string }): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes);
  const xmlBytes = new TextEncoder().encode(xml);
  await doc.attach(xmlBytes, FACTURX_FILENAME, {
    mimeType: "text/xml",
    description: "Factur-X/ZUGFeRD invoice (EN 16931)",
    creationDate: new Date(),
    modificationDate: new Date(),
    afRelationship: AFRelationship.Alternative,
  });
  try {
    const names = lk(doc.catalog, PDFName.of("Names"), PDFDict);
    const ef = lk(names, PDFName.of("EmbeddedFiles"), PDFDict);
    const arr = lk(ef, PDFName.of("Names"), PDFArray);
    if (arr) {
      for (let i = 1; i < arr.size(); i += 2) {
        const spec = lk(arr, i, PDFDict);
        if (spec) spec.set(PDFName.of("AFRelationship"), PDFName.of("Alternative"));
      }
    }
  } catch {
    /* best effort */
  }
  const xmp = new TextEncoder().encode(buildXmp(meta.invoiceNumber, meta.seller, meta.locale));
  const metaStream = doc.context.stream(xmp, { Type: "Metadata", Subtype: "XML" });
  const metaRef = doc.context.register(metaStream);
  doc.catalog.set(PDFName.of("Metadata"), metaRef);
  doc.setProducer("EuroMCP (pdf-lib)");
  doc.setCreator("EuroMCP");
  doc.setTitle("Invoice " + meta.invoiceNumber);
  return doc.save({ useObjectStreams: false });
}

export interface EmbeddedFile { name: string; bytes: Uint8Array }

/** Safe lookup: returns undefined instead of throwing on missing keys or type mismatch. */
function lk(c: { lookup(k: any, ...t: any[]): any } | undefined, k: any, ...types: any[]): any {
  if (!c) return undefined;
  try { return c.lookup(k, ...types); } catch { return undefined; }
}

function textOf(o: unknown): string | null {
  if (o instanceof PDFString || o instanceof PDFHexString) return o.decodeText();
  return null;
}

function pushSpec(spec: PDFDict | undefined, out: EmbeddedFile[]): void {
  if (!spec) return;
  const efd = lk(spec, PDFName.of("EF"), PDFDict);
  const stream = lk(efd, PDFName.of("UF")) ?? lk(efd, PDFName.of("F"));
  const name = textOf(lk(spec, PDFName.of("UF"))) ?? textOf(lk(spec, PDFName.of("F"))) ?? "";
  if (stream instanceof PDFRawStream && !out.some((o) => o.name === name)) out.push({ name, bytes: decodePDFRawStream(stream).decode() });
}

function collectNameTree(dict: PDFDict, out: EmbeddedFile[], depth = 0): void {
  if (depth > 20) return;
  const names = lk(dict, PDFName.of("Names"), PDFArray);
  if (names) {
    for (let i = 0; i + 1 < names.size(); i += 2) {
      const key = textOf(lk(names, i, PDFString, PDFHexString)) ?? "";
      const spec = lk(names, i + 1, PDFDict);
      if (!spec) continue;
      const before = out.length;
      pushSpec(spec, out);
      const added = out[before];
      if (added && !added.name) added.name = key;
    }
  }
  const kids = lk(dict, PDFName.of("Kids"), PDFArray);
  if (kids) {
    for (let i = 0; i < kids.size(); i++) {
      const kid = lk(kids, i, PDFDict);
      if (kid) collectNameTree(kid, out, depth + 1);
    }
  }
}

/** List every embedded file of a PDF (catalog /Names /EmbeddedFiles and /AF fallbacks). */
export async function listEmbeddedFiles(pdfBytes: Uint8Array): Promise<EmbeddedFile[]> {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  const out: EmbeddedFile[] = [];
  const names = lk(doc.catalog, PDFName.of("Names"), PDFDict);
  const ef = lk(names, PDFName.of("EmbeddedFiles"), PDFDict);
  if (ef) collectNameTree(ef, out);
  const af = lk(doc.catalog, PDFName.of("AF"), PDFArray);
  if (af) for (let i = 0; i < af.size(); i++) pushSpec(lk(af, i, PDFDict), out);
  for (const page of doc.getPages()) {
    const paf = lk(page.node, PDFName.of("AF"), PDFArray);
    if (paf) for (let i = 0; i < paf.size(); i++) pushSpec(lk(paf, i, PDFDict), out);
    const annots = lk(page.node, PDFName.of("Annots"), PDFArray);
    if (annots) {
      for (let i = 0; i < annots.size(); i++) {
        const a = lk(annots, i, PDFDict);
        if (a && a.get(PDFName.of("Subtype"))?.toString() === "/FileAttachment") pushSpec(lk(a, PDFName.of("FS"), PDFDict), out);
      }
    }
  }
  return out;
}

const PREFERRED = ["factur-x.xml", "zugferd-invoice.xml", "zugferd_invoice.xml", "xrechnung.xml", "order-x.xml"];

export function looksLikeXml(bytes: Uint8Array): boolean {
  const head = new TextDecoder("utf-8").decode(bytes.subarray(0, 200)).replace(/^\uFEFF/, "").trimStart();
  return head.startsWith("<");
}

export function pickInvoiceXml(files: EmbeddedFile[]): EmbeddedFile | null {
  const xmls = files.filter((f) => /\.xml$/i.test(f.name) || looksLikeXml(f.bytes));
  for (const p of PREFERRED) {
    const hit = xmls.find((f) => f.name.toLowerCase() === p);
    if (hit) return hit;
  }
  return xmls[0] ?? null;
}

export function decodeXmlBytes(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 120));
  const m = /encoding=["']([^"']+)["']/i.exec(head);
  const enc = m?.[1]?.toLowerCase();
  if (enc && enc !== "utf-8" && enc !== "utf8") {
    try { return new TextDecoder(enc).decode(bytes); } catch { /* fall through */ }
  }
  return new TextDecoder("utf-8").decode(bytes).replace(/^\uFEFF/, "");
}
