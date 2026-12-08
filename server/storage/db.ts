import { randomUUID } from 'node:crypto';
import type { DocumentMetadata, QuizAttempt, StudyPlan } from '../types.js';
import { currentWorkspace } from './workspace.js';

export const storage = {
  getDocuments(userId?: string) {
    const workspace = currentWorkspace();
    return userId && userId !== workspace.user.id ? [] : workspace.data.documents ?? [];
  },

  addDocument(document: DocumentMetadata) {
    const workspace = currentWorkspace();
    workspace.data.documents = [{ ...document, userId: workspace.user.id }, ...this.getDocuments()];
    workspace.dirty = true;
  },

  removeDocument(id: string) {
    const workspace = currentWorkspace();
    workspace.data.documents = this.getDocuments().filter((document) => document.id !== id);
    const deckIds = new Set(workspace.data.studyMaterials?.filter(m => m.documentId === id).map(m => m.id));
    workspace.data.reviews = workspace.data.reviews?.filter(r => !deckIds.has(r.deckId));
    workspace.data.evaluations = workspace.data.evaluations?.filter(r => r.documentId !== id && !r.passages.some(p => p.documentId === id));
    workspace.data.studyMaterials = workspace.data.studyMaterials?.filter((material) => material.documentId !== id);
    workspace.dirty = true;
  },

  getQuizAttempts(userId?: string) {
    const workspace = currentWorkspace();
    return userId && userId !== workspace.user.id ? [] : workspace.data.quizAttempts ?? [];
  },

  addQuizAttempt(attempt: QuizAttempt) {
    const workspace = currentWorkspace();
    workspace.data.quizAttempts = [{ ...attempt, userId: workspace.user.id }, ...this.getQuizAttempts()];
    workspace.dirty = true;
  },

  getStudyPlans(userId?: string) {
    const workspace = currentWorkspace();
    return userId && userId !== workspace.user.id ? [] : workspace.data.studyPlans ?? [];
  },

  saveStudyPlan(plan: StudyPlan) {
    const workspace = currentWorkspace();
    workspace.data.studyPlans = [{ ...plan, userId: workspace.user.id }, ...this.getStudyPlans()];
    workspace.dirty = true;
  },

  saveStudyMaterial(documentId: string, type: 'summary' | 'flashcards', content: unknown) {
    const workspace = currentWorkspace();
    const id = randomUUID();
    workspace.data.studyMaterials = [
      { id, documentId, type, content, createdAt: new Date().toISOString() },
      ...(workspace.data.studyMaterials ?? []),
    ];
    workspace.dirty = true;
    return id;
  },
};
