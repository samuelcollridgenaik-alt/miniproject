import { AsyncLocalStorage } from 'node:async_hooks';
import type { DocumentChunk, DocumentMetadata, QuizAttempt, StudyPlan, UserProfile } from '../types.js';

interface StudyMaterial {
  id: string;
  documentId: string;
  type: 'summary' | 'flashcards';
  content: unknown;
  createdAt: string;
}

export interface WorkspaceData {
  documents?: DocumentMetadata[];
  chunks?: DocumentChunk[];
  quizAttempts?: QuizAttempt[];
  studyPlans?: StudyPlan[];
  studyMaterials?: StudyMaterial[];
}

export interface WorkspaceContext {
  user: UserProfile;
  revision: number;
  data: WorkspaceData;
  dirty?: boolean;
}

export const workspaceContext = new AsyncLocalStorage<WorkspaceContext>();

export function currentWorkspace() {
  const workspace = workspaceContext.getStore();
  if (!workspace) throw new Error('An authenticated workspace is required.');
  return workspace;
}
