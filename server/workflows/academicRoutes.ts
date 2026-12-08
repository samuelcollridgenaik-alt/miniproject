import { vectorStore } from "../rag/vectorStore.js";
import { Router } from "express";
import { randomUUID } from "node:crypto";
import { currentWorkspace } from "../storage/workspace.js";
import { publicQuiz, reviewCard } from "./practice.js";
import type { Flashcard } from "./studyMaterialService.js";

export const academicRoutes = Router();
academicRoutes.get("/quizzes", (_req, res) => {
  res.json({
    quizzes: (currentWorkspace().data.quizzes ?? []).map(
      ({ id, title, createdAt }) => ({ id, title, createdAt }),
    ),
  });
});
academicRoutes.get("/quizzes/:id", (req, res) => {
  const { data } = currentWorkspace();
  const quiz = data.quizzes?.find((q) => q.id === req.params.id);
  if (!quiz) return res.status(404).json({ error: "Quiz not found." });
  const attempt = data.quizAttempts?.find((a) => a.quizId === quiz.id) ?? null;
  res.json({
    questions: attempt ? quiz.questions : publicQuiz(quiz).questions,
    attempt,
  });
});

academicRoutes.get("/study/library/:documentId", (req, res) => {
  const { data } = currentWorkspace();
  if (!data.documents?.some((d) => d.id === req.params.documentId))
    return res.status(404).json({ error: "Document not found." });
  const materials = (data.studyMaterials ?? []).filter(
    (m) => m.documentId === req.params.documentId,
  );
  const decks = materials
    .filter((m) => m.type === "flashcards")
    .map((deck) => {
      const cards = deck.content as Flashcard[];
      return {
        id: deck.id,
        createdAt: deck.createdAt,
        cards: cards.filter((card) => {
          const last = data.reviews?.find(
            (r) => r.deckId === deck.id && r.cardId === card.id,
          );
          return !last || last.due <= Date.now();
        }),
      };
    });
  res.json({
    decks,
    summary: materials.find((m) => m.type === "summary")?.content ?? null,
  });
});
academicRoutes.post("/study/reviews", (req, res) => {
  const { deckId, cardId, rating } = req.body;
  const deck = currentWorkspace().data.studyMaterials?.find(
    (d) => d.type === "flashcards" && d.id === deckId,
  );
  if (!(deck?.content as Flashcard[] | undefined)?.some((c) => c.id === cardId))
    return res.status(404).json({ error: "Card not found." });
  if (!["hard", "good", "easy"].includes(rating))
    return res.status(400).json({ error: "Choose a rating." });
  res.json(reviewCard(deckId, cardId, rating));
});

academicRoutes.get("/workspace/settings", (_req, res) => {
  const { data } = currentWorkspace();
  res.json({
    preferences: data.preferences ?? {},
    subjects: data.subjects ?? [],
  });
});
academicRoutes.patch("/workspace/preferences", (req, res) => {
  const ws = currentWorkspace();
  const { theme, provider, onboarded } = req.body;
  if (
    (theme !== undefined && !["dark", "light"].includes(theme)) ||
    (provider !== undefined &&
      !["gemini", "gemini-lite", "groq", "cognify-curriculum"].includes(
        provider,
      )) ||
    (onboarded !== undefined && typeof onboarded !== "boolean")
  )
    return res.status(400).json({ error: "Invalid preference." });
  ws.data.preferences = {
    ...ws.data.preferences,
    ...Object.fromEntries(
      Object.entries({ theme, provider, onboarded }).filter(
        ([, v]) => v !== undefined,
      ),
    ),
  };
  ws.dirty = true;
  res.json(ws.data.preferences);
});
academicRoutes.post("/workspace/subjects", (req, res) => {
  const ws = currentWorkspace();
  const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
  if (!name || name.length > 100)
    return res
      .status(400)
      .json({ error: "Enter a subject name of up to 100 characters." });
  const subjects = (ws.data.subjects ??= []);
  const existing = subjects.find(
    (s) => s.name.toLowerCase() === name.toLowerCase(),
  );
  if (existing) return res.json(existing);
  const subject = { id: randomUUID(), name };
  subjects.push(subject);
  ws.dirty = true;
  res.status(201).json(subject);
});
academicRoutes.patch("/documents/:id/subject", (req, res) => {
  const ws = currentWorkspace();
  const doc = ws.data.documents?.find((d) => d.id === req.params.id);
  const subject = ws.data.subjects?.find((s) => s.id === req.body.subjectId);
  if (!doc || (!subject && req.body.subjectId !== null))
    return res.status(404).json({ error: "Document or subject not found." });
  doc.subjectId = subject?.id;
  ws.dirty = true;
  res.json({ success: true });
});

academicRoutes.get("/workspace/chat", (_req, res) => {
  res.json(currentWorkspace().data.chat ?? { version: 0, value: null });
});
academicRoutes.put("/workspace/chat", (req, res) => {
  const ws = currentWorkspace();
  const { value, version } = req.body;
  if (version !== (ws.data.chat?.version ?? 0))
    return res
      .status(409)
      .json({ error: "Conversation history changed. Reload before editing." });
  if (
    !Array.isArray(value?.conversations) ||
    !value.conversations.length ||
    value.conversations.length > 500 ||
    !Array.isArray(value.open) ||
    !value.conversations.some((c: { id: string }) => c?.id === value.active) ||
    value.conversations.some(
      (c: Record<string, unknown>) =>
        !c ||
        typeof c.id !== "string" ||
        typeof c.title !== "string" ||
        typeof c.draft !== "string" ||
        typeof c.documentId !== "string" ||
        !["kid", "scholar"].includes(String(c.mode)) ||
        !Number.isFinite(c.updatedAt) ||
        !Array.isArray(c.turns) ||
        c.turns.some(
          (t) =>
            !t ||
            typeof t.id !== "string" ||
            typeof t.question !== "string" ||
            (t.answer != null &&
              (typeof t.answer.answer !== "string" ||
                !Array.isArray(t.answer.citations))) ||
            (t.error != null && typeof t.error !== "string"),
        ),
    )
  )
    return res.status(422).json({ error: "Invalid conversation history." });
  ws.data.chat = { value, version: version + 1 };
  ws.dirty = true;
  res.json({ version: version + 1 });
});

function focusState() {
  const ws = currentWorkspace();
  const timer = ws.data.timer ?? {
    mode: "work" as const,
    remaining: 1500,
    started: null,
  };
  const time = Date.now();
  const seconds =
    timer.started === null
      ? timer.remaining
      : Math.max(
          0,
          timer.remaining - Math.floor((time - timer.started) / 1000),
        );
  if (seconds === 0 && timer.started !== null) {
    if (timer.mode === "work")
      (ws.data.focusSessions ??= []).push({
        completedAt: timer.started + timer.remaining * 1000,
        durationSeconds: 1500,
      });
    ws.data.timer = {
      mode: timer.mode === "work" ? "break" : "work",
      remaining: timer.mode === "work" ? 300 : 1500,
      started: null,
    };
    ws.dirty = true;
    return ws.data.timer;
  }
  return { ...timer, remaining: seconds };
}
academicRoutes.post("/focus/:action", (req, res) => {
  const ws = currentWorkspace();
  let timer = focusState();
  switch (req.params.action) {
    case "start":
      if (timer.started === null) {
        timer = { ...timer, started: Date.now() };
        ws.data.timer = timer;
        ws.dirty = true;
      }
      break;
    case "pause":
      if (timer.started !== null) {
        timer = { ...timer, started: null };
        ws.data.timer = timer;
        ws.dirty = true;
      }
      break;
    case "reset":
      timer = {
        mode: timer.mode,
        remaining: timer.mode === "work" ? 1500 : 300,
        started: null,
      };
      ws.data.timer = timer;
      ws.dirty = true;
      break;
    case "state":
      break;
    default:
      return res.status(404).json({ error: "Unknown timer action." });
  }
  res.json({ ...timer, completed: ws.data.focusSessions?.length ?? 0 });
});

academicRoutes.get("/evaluation/runs", (_req, res) =>
  res.json({ runs: currentWorkspace().data.evaluations ?? [] }),
);
academicRoutes.post("/evaluation/runs", async (req, res) => {
  const ws = currentWorkspace();
  const { question, documentId, page } = req.body;
  const doc = ws.data.documents?.find((d) => d.id === documentId);
  if (!doc)
    return res.status(404).json({ error: "Expected document not found." });
  if (
    typeof question !== "string" ||
    !question.trim() ||
    question.length > 2000 ||
    (page != null &&
      (!Number.isInteger(page) ||
        page < 1 ||
        page > (doc.pageOrSlideCount ?? 1)))
  )
    return res
      .status(422)
      .json({ error: "Enter a question and a valid source page." });
  try {
    const results = (await vectorStore.search(question, 5)).filter(
      (r) => r.similarityScore > 0,
    );
    const rank = results.findIndex(
      (r) =>
        r.chunk.documentId === doc.id &&
        (page == null || r.chunk.pageOrSlideNumber === page),
    );
    const run = {
      id: randomUUID(),
      question: question.trim(),
      documentId,
      page,
      at: new Date().toISOString(),
      expectedRank: rank < 0 ? null : rank + 1,
      passages: results.map((r) => ({
        documentId: r.chunk.documentId,
        citation: r.citation,
        excerpt: r.chunk.text.slice(0, 240),
        similarity: r.similarityScore,
      })),
    };
    (ws.data.evaluations ??= []).unshift(run);
    ws.dirty = true;
    res.json(run);
  } catch {
    res
      .status(503)
      .json({ error: "Retrieval evaluation failed. Please retry." });
  }
});
