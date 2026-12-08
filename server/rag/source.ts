import type { DocumentChunk } from "../types.js";
export function sourceCitation(chunk: DocumentChunk) {
  const kind =
    chunk.fileType === "pptx"
      ? "Slide"
      : chunk.fileType === "pdf"
        ? "Page"
        : "Section";
  return `[Doc: "${chunk.documentTitle}", ${chunk.pageOrSlideNumber ? kind + " " + chunk.pageOrSlideNumber : "Chunk " + (chunk.chunkIndex + 1)}]`;
}
