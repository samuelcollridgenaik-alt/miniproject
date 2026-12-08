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
  evaluations?: {id:string; question:string;documentId:string;page:number|null;at:string;expectedRank:number|null;passages:{documentId:string;citation:string;excerpt:string;similarity:number}[]}[];
  quizzes?: import('../workflows/practice.js').Quiz[];
  reviews?: import('../workflows/practice.js').CardReview[];
  subjects?: {id: string; name: string}[];
  preferences?: {theme?: 'dark' | 'light'; provider?: string; onboarded?: boolean};
  chat?: {version: number; value: unknown};
  timer?: { mode: 'work' | 'break'; remaining: number; started: number | null };
  focusSessions?: {completedAt: number; durationSeconds: number}[];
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
  aiEvents?: {provider: string; model: string; success: boolean; latencyMs: number; promptTokens?: number; completionTokens?: number; totalTokens?: number}[];
}

export const workspaceContext = new AsyncLocalStorage<WorkspaceContext>();

export function currentWorkspace() {
  const workspace = workspaceContext.getStore();
  if (!workspace) throw new Error('An authenticated workspace is required.');
  return workspace;
}
