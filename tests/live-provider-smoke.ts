// Run with a configured .env. Sends only the public test passage below to each enabled provider.
import assert from "node:assert/strict";
import { CONFIG } from "../server/config.js";
import {
  workspaceContext,
  type WorkspaceContext,
} from "../server/storage/workspace.js";
import { vectorStore } from "../server/rag/vectorStore.js";
import { ragPipeline } from "../server/rag/ragPipeline.js";
import type { LLMProviderId } from "../server/types.js";

const providers: LLMProviderId[] = [];
if (CONFIG.gemini.apiKey) providers.push("gemini");
if (CONFIG.groq.apiKey) providers.push("groq");
if (!providers.length)
  throw new Error(
    "Configure GEMINI_API_KEY or GROQ_API_KEY in the private environment.",
  );
const context: WorkspaceContext = {
  user: {
    id: "integration",
    name: "Integration",
    email: "integration@example.com",
    role: "student",
    createdAt: "",
  },
  revision: 0,
  data: {},
};
await workspaceContext.run(context, async () => {
  const text =
    "Durability preserves committed database changes after a restart.";
  await vectorStore.addChunks([
    {
      id: "excerpt",
      documentId: "sql",
      documentTitle: "Transactions",
      chunkIndex: 0,
      text,
      characterCount: text.length,
      pageOrSlideNumber: 2,
      fileType: "pdf",
    },
  ]);
  for (const provider of providers) {
    let streamed = "";
    const answer = await ragPipeline.answerGroundedQuestion(
      "How does durability preserve committed database changes after a restart?",
      {
        preferredProvider: provider,
        documentIdFilter: "sql",
        onDelta: (part) => {
          streamed += part;
        },
      },
    );
    assert.ok(streamed.length > 0);
    assert.equal(answer.provider, provider);
    assert.ok(
      answer.isSufficientlyGrounded &&
        answer.citations.some(
          (c) => c.pageOrSlide === 2 && c.source === "Transactions",
        ),
    );
    assert.ok(
      context.aiEvents?.some(
        (event) => event.provider === provider && event.success,
      ),
    );
    console.log(
      provider +
        " passed live streaming and citation checks for " +
        answer.model,
    );
  }
});
