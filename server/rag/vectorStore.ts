import {sourceCitation} from './source.js';
import { DocumentChunk, RetrievalResult } from '../types.js';
import { geminiAdapter } from '../orchestrator/geminiAdapter.js';
import { CONFIG } from '../config.js';
import { currentWorkspace } from '../storage/workspace.js';

export class VectorStore {
  /**
   * Deterministic Term-Frequency / Lexical Vectorizer for fallback
   */
  private lexicalVector(text: string) {
    const weights: Record<string,number> = Object.create(null);
    for (const term of text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []) weights[term] = (weights[term] ?? 0) + 1;
    const terms = Object.keys(weights);
    let norm = 0;
    for (const term of terms) {weights[term] = 1+Math.log(weights[term]); norm += weights[term] ** 2;}
    for (const term of terms) weights[term] /= Math.sqrt(norm);
    return weights;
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
  public async addChunks(chunks: DocumentChunk[], progress?: (count:number) => void): Promise<void> {
    const workspace = currentWorkspace();
    let indexed = 0;
    for (const chunk of chunks) {
      chunk.lexical = this.lexicalVector(chunk.text);
      if (geminiAdapter.isConfigured()) {
        try {
          chunk.embedding = (await geminiAdapter.generateEmbedding(chunk.text)) ?? undefined;
          if (chunk.embedding) chunk.embeddingModel = CONFIG.gemini.embeddingModel;
        } catch {
          // Lexical retrieval remains available when embedding fails.
        }
      }
      progress?.(++indexed);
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

    const queryWeights = Object.entries(this.lexicalVector(query));
    for (const chunk of candidateChunks) {
      if (isRealEmbedding && queryEmbedding && chunk.embedding?.length === queryEmbedding.length && chunk.embeddingModel === CONFIG.gemini.embeddingModel) {
        scored.push({chunk,similarity:this.cosineSimilarity(queryEmbedding,chunk.embedding)});
      } else {
        const lexical = chunk.lexical ?? this.lexicalVector(chunk.text);
        const similarity = queryWeights.reduce((sum,[term,weight]) => sum + weight * (Object.hasOwn(lexical,term) ? lexical[term] : 0),0);
        scored.push({chunk,similarity});
      }
    }

    // Sort descending by similarity
    scored.sort((a, b) => b.similarity - a.similarity);

    const topResults = scored.slice(0, topK);

    return topResults.map(({ chunk, similarity }) => {
      const citation = sourceCitation(chunk);
      return {
        chunk,
        similarityScore: Math.round(similarity * 1000) / 1000,
        citation,
      };
    });
  }

}

export const vectorStore = new VectorStore();
