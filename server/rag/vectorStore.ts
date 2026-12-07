import { DocumentChunk, RetrievalResult } from '../types.js';
import { geminiAdapter } from '../orchestrator/geminiAdapter.js';
import { CONFIG } from '../config.js';
import { currentWorkspace } from '../storage/workspace.js';

export class VectorStore {
  /**
   * Deterministic Term-Frequency / Lexical Vectorizer for fallback
   */
  private createLocalVector(text: string, vocabulary: string[]): number[] {
    const clean = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
    const tokens = clean.split(/\s+/).filter((t) => t.length > 2);
    const counts = new Map<string, number>();

    for (const t of tokens) {
      counts.set(t, (counts.get(t) || 0) + 1);
    }

    const vector: number[] = new Array(vocabulary.length).fill(0);
    for (let i = 0; i < vocabulary.length; i++) {
      const term = vocabulary[i];
      if (counts.has(term)) {
        // Log-normalized term frequency
        vector[i] = 1 + Math.log(counts.get(term)!);
      }
    }

    // Unit normalize
    const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0));
    if (norm > 0) {
      for (let i = 0; i < vector.length; i++) {
        vector[i] /= norm;
      }
    }
    return vector;
  }

  private buildVocabulary(): string[] {
    const vocabSet = new Set<string>();
    for (const chunk of this.getAllChunks()) {
      const clean = chunk.text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
      const words = clean.split(/\s+/).filter((w) => w.length > 2);
      for (const w of words) {
        vocabSet.add(w);
      }
    }
    return Array.from(vocabSet).sort();
  }

  /**
   * Cosine Similarity calculation
   */
  public cosineSimilarity(vecA: number[], vecB: number[]): number {
    if (vecA.length !== vecB.length || vecA.length === 0) return 0;
    let dot = 0;
    let normA = 0;
    let normB = 0;

    for (let i = 0; i < vecA.length; i++) {
      dot += vecA[i] * vecB[i];
      normA += vecA[i] * vecA[i];
      normB += vecB[i] * vecB[i];
    }

    if (normA === 0 || normB === 0) return 0;
    return dot / (Math.sqrt(normA) * Math.sqrt(normB));
  }

  /**
   * Add and index chunks
   */
  public async addChunks(chunks: DocumentChunk[]): Promise<void> {
    const workspace = currentWorkspace();
    for (const chunk of chunks) {
      if (geminiAdapter.isConfigured()) {
        try {
          chunk.embedding = (await geminiAdapter.generateEmbedding(chunk.text)) ?? undefined;
        } catch {
          // Lexical retrieval remains available when embedding fails.
        }
      }
    }
    workspace.data.chunks = [...this.getAllChunks(), ...chunks];
    workspace.dirty = true;
  }

  public removeDocument(documentId: string): void {
    const workspace = currentWorkspace();
    workspace.data.chunks = this.getAllChunks().filter((chunk) => chunk.documentId !== documentId);
    workspace.dirty = true;
  }

  public getAllChunks(): DocumentChunk[] {
    return currentWorkspace().data.chunks ?? [];
  }

  public getDocumentChunks(documentId: string): DocumentChunk[] {
    return this.getAllChunks().filter((chunk) => chunk.documentId === documentId);
  }

  /**
   * Semantic search across indexed chunks
   */
  public async search(query: string, topK: number = CONFIG.rag.topK, documentIdFilter?: string): Promise<RetrievalResult[]> {
    const candidateChunks = documentIdFilter
      ? this.getDocumentChunks(documentIdFilter)
      : this.getAllChunks();

    if (candidateChunks.length === 0) return [];

    let queryEmbedding: number[] | null = null;
    let isRealEmbedding = false;

    // Check if we can get a real Gemini embedding for the query
    if (geminiAdapter.isConfigured()) {
      try {
        queryEmbedding = await geminiAdapter.generateEmbedding(query);
        if (queryEmbedding) isRealEmbedding = true;
      } catch (e) {
        queryEmbedding = null;
      }
    }

    const scored: Array<{ chunk: DocumentChunk; similarity: number }> = [];

    if (isRealEmbedding && queryEmbedding) {
      for (const chunk of candidateChunks) {
        const chunkEmb = chunk.embedding;
        if (chunkEmb && chunkEmb.length === queryEmbedding.length) {
          const sim = this.cosineSimilarity(queryEmbedding, chunkEmb);
          scored.push({ chunk, similarity: sim });
        } else {
          // If chunk lacked real embedding, compute on the fly or score via fallback
          scored.push({ chunk, similarity: 0.1 });
        }
      }
    } else {
      // Local TF-IDF Vectorizer
      const vocab = this.buildVocabulary();
      const queryVec = this.createLocalVector(query, vocab);

      for (const chunk of candidateChunks) {
        const chunkVec = this.createLocalVector(chunk.text, vocab);
        const sim = this.cosineSimilarity(queryVec, chunkVec);
        scored.push({ chunk, similarity: sim });
      }
    }

    // Sort descending by similarity
    scored.sort((a, b) => b.similarity - a.similarity);

    const topResults = scored.slice(0, topK);

    return topResults.map(({ chunk, similarity }) => {
      const pageOrSlideLabel = chunk.pageOrSlideNumber
        ? (chunk.documentTitle.toLowerCase().includes('slide') || chunk.documentTitle.toLowerCase().includes('ppt')
            ? `Slide ${chunk.pageOrSlideNumber}`
            : `Page ${chunk.pageOrSlideNumber}`)
        : `Chunk #${chunk.chunkIndex + 1}`;

      const citation = `[Doc: "${chunk.documentTitle}", ${pageOrSlideLabel}]`;

      return {
        chunk,
        similarityScore: Math.round(similarity * 1000) / 1000,
        citation,
      };
    });
  }

}

export const vectorStore = new VectorStore();
