import type { LLMProvider } from '../types.js';

// Keep the persisted provider ID for existing preferences. Local retrieval is implemented in ragPipeline.
export const cognifyCurriculumAdapter: LLMProvider = {
  id: 'cognify-curriculum', name: 'Extract from my notes', family: 'Local retrieval', defaultModel: 'local-extractive',
  isConfigured: () => true,
  async ping() {return {ok:true,latencyMs:0};},
  async generate() {throw new Error('Select a remote provider for generative tasks.');},
};
