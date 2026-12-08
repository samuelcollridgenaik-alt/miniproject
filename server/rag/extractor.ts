import {recognizePng,transcribeWav,MediaUnavailable} from "./media.js";
import path from "node:path";
import yauzl from "yauzl";
import { XMLParser } from "fast-xml-parser";

export interface ExtractedPage {
  pageOrSlideNumber: number;
  text: string;
}
export interface ExtractedDocument {
  title: string;
  fileType: "pdf" | "pptx" | "txt" | "png" | "wav";
  pages: ExtractedPage[];
  fullText: string;
  totalCharacters: number;
  totalCount: number;
}
export class DocumentInputError extends Error {}
const limit = 500_000;
function result(
  fileName: string,
  fileType: ExtractedDocument["fileType"],
  pages: ExtractedPage[],
  totalCount: number,
) {
  const fullText = pages.map((p) => p.text).join("\n\n");
  if (!fullText.trim())
    throw new DocumentInputError(
      "No readable text. Upload a text-based document.",
    );
  if (fullText.length > limit)
    throw new DocumentInputError(
      "Document exceeds 500,000 extracted characters.",
    );
  return {
    title: path.basename(fileName, path.extname(fileName)),
    fileType,
    pages,
    fullText,
    totalCharacters: fullText.length,
    totalCount,
  };
}
async function slideParts(buffer: Buffer): Promise<Map<string, string>> {
  const zip = await new Promise<yauzl.ZipFile>((resolve, reject) =>
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (e, z) =>
      e || !z ? reject(e) : resolve(z),
    ),
  );
  return new Promise((resolve, reject) => {
    const parts = new Map<string, string>();
    let expanded = 0;
    const fail = () => {
      zip.close();
      reject(new DocumentInputError("Invalid or oversized slide archive."));
    };
    if (zip.entryCount > 4000) return fail();
    zip.on("error", fail);
    zip.on("end", () => resolve(parts));
    zip.on("entry", (entry: yauzl.Entry) => {
      if (
        !/^(ppt\/slides\/slide\d+\.xml|ppt\/presentation\.xml|ppt\/_rels\/presentation\.xml\.rels)$/.test(
          entry.fileName,
        )
      )
        return zip.readEntry();
      expanded += entry.uncompressedSize;
      if (
        expanded > 16_000_000 ||
        entry.uncompressedSize > 2_000_000 ||
        parts.has(entry.fileName)
      )
        return fail();
      zip.openReadStream(entry, (error, stream) => {
        if (error || !stream) return fail();
        const chunks: Buffer[] = [];
        let bytes = 0;
        stream.on("error", fail);
        stream.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > entry.uncompressedSize) {
            stream.destroy();
            fail();
            return;
          }
          chunks.push(chunk);
        });
        stream.on("end", () => {
          const xml = Buffer.concat(chunks).toString("utf8");
          if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return fail();
          parts.set(entry.fileName, xml);
          zip.readEntry();
        });
      });
    });
    zip.readEntry();
  });
}
function asArray<T>(value: T | T[] | undefined): T[] {
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
}
export class DocumentExtractor {
  extractTxt(buffer: Buffer, fileName: string) {
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    } catch {
      throw new DocumentInputError("Text files must use UTF-8.");
    }
    if (/[\x00-\x08\x0e-\x1f]/.test(text))
      throw new DocumentInputError("Binary content is not a text document.");
    return result(fileName, "txt", [{ pageOrSlideNumber: 1, text }], 1);
  }
  async extractPdf(buffer: Buffer, fileName: string) {
    if (!buffer.subarray(0, 5).equals(Buffer.from("%PDF-")))
      throw new DocumentInputError("Invalid PDF signature.");
    const { PDFParse } = await import("pdf-parse");
    const parser = new PDFParse({
      data: new Uint8Array(buffer),
      isEvalSupported: false,
      useSystemFonts: false,
    });
    try {
      const info = await parser.getInfo();
      if (info.total > 300)
        throw new DocumentInputError("Limit PDFs to 300 pages.");
      const pages: ExtractedPage[] = [];
      let length = 0;
      for (let n = 1; n <= info.total; n++) {
        const page = (await parser.getText({ partial: [n], pageJoiner: "" }))
          .pages[0];
        if (!page) continue;
        length += page.text.length;
        if (length > limit)
          throw new DocumentInputError("Document is too long.");
        pages.push({ pageOrSlideNumber: page.num, text: page.text });
      }
      return result(fileName, "pdf", pages, info.total);
    } finally {
      await parser.destroy();
    }
  }
  async extractPptx(buffer: Buffer, fileName: string) {
    const parts = await slideParts(buffer);
    const parser = new XMLParser({
      ignoreAttributes: false,
      parseTagValue: false,
      processEntities: false,
    });
    const presentation = parser.parse(parts.get("ppt/presentation.xml") ?? "")[
      "p:presentation"
    ];
    const relationships = parser.parse(
      parts.get("ppt/_rels/presentation.xml.rels") ?? "",
    ).Relationships;
    const slides = asArray<any>(presentation?.["p:sldIdLst"]?.["p:sldId"]);
    if (!slides.length || slides.length > 300)
      throw new DocumentInputError("Invalid or oversized presentation.");
    const refs = new Map(
      asArray<any>(relationships?.Relationship)
        .filter(
          (r) => !r["@_TargetMode"] && String(r["@_Type"]).endsWith("/slide"),
        )
        .map((r) => [r["@_Id"], r["@_Target"]]),
    );
    const ordered = new XMLParser({
      preserveOrder: true,
      parseTagValue: false,
      trimValues: false,
      processEntities: false,
    });
    const textNodes = (nodes: Record<string, any>[], words: string[]) => {
      for (const node of nodes)
        for (const [key, value] of Object.entries(node)) {
          if (key === "a:t")
            words.push(
              value
                .map((v: Record<string, string>) => v["#text"] ?? "")
                .join(""),
            );
          else if (Array.isArray(value)) textNodes(value, words);
        }
    };
    const pages = slides.map((slide, index) => {
      const target = refs.get(slide["@_r:id"]);
      const key =
        typeof target === "string"
          ? path.posix.resolve("/ppt", target).slice(1)
          : "";
      const xml = parts.get(key);
      if (!xml || !/^ppt\/slides\/slide\d+\.xml$/.test(key))
        throw new DocumentInputError("Missing slide content.");
      const words: string[] = [];
      textNodes(ordered.parse(xml), words);
      return {
        pageOrSlideNumber: index + 1,
        text: words
          .join(" ")
          .replace(
            /&(amp|lt|gt|quot|apos);/g,
            (_, name: string) =>
              ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[name] ??
              "",
          ),
      };
    });
    return result(fileName, "pptx", pages, pages.length);
  }
  async extract(buffer: Buffer, fileName: string) {
    const ext = path.extname(fileName).toLowerCase();
    try {
      if (ext === ".png" || ext === ".wav") {
        const text=ext===".png"?await recognizePng(buffer):await transcribeWav(buffer);
        return result(fileName,ext===".png"?"png":"wav",[{pageOrSlideNumber:1,text}],1);
      }
      if (ext === ".pdf") return await this.extractPdf(buffer, fileName);
      if (ext === ".pptx") return await this.extractPptx(buffer, fileName);
      if (ext === ".txt") return this.extractTxt(buffer, fileName);
      throw new DocumentInputError("Choose a PDF, PPTX or TXT file.");
    } catch (error) {
      if (error instanceof MediaUnavailable || error instanceof DocumentInputError) throw error;
      throw new DocumentInputError(
        "This file could not be read. Check its format or export it again.",
      );
    }
  }
}
export const documentExtractor = new DocumentExtractor();
