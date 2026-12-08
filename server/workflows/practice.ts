import { randomUUID } from "node:crypto";
import { currentWorkspace } from "../storage/workspace.js";
import type { QuizAttempt, QuizQuestion } from "../types.js";

export interface Quiz {
  id: string;
  documentId: string;
  title: string;
  questions: QuizQuestion[];
  createdAt: string;
}

export function publicQuiz(quiz: Quiz) {
  return {
    ...quiz,
    questions: quiz.questions.map(
      ({ correctAnswer, explanation, ...question }) => question,
    ),
  };
}

export function grade(quiz: Quiz, answers: unknown): QuizAttempt {
  if (!answers || typeof answers !== "object" || Array.isArray(answers))
    throw Error("Submit your choices.");
  const choices = answers as Record<string, unknown>;
  if (Object.keys(choices).length !== quiz.questions.length)
    throw Error("Answer every question.");
  const topics: QuizAttempt["topicBreakdown"] = Object.create(null);
  const items = quiz.questions.map((q) => {
    const selectedAnswer = choices[q.id];
    if (!q.options.some((option) => option.key === selectedAnswer))
      throw Error("Invalid answer.");
    const correct = q.correctAnswer === selectedAnswer;
    const topic = (topics[q.topicTag] ??= {
      correct: 0,
      total: 0,
      percentage: 0,
    });
    topic.total++;
    topic.correct += Number(correct);
    topic.percentage = Math.round((100 * topic.correct) / topic.total);
    return {
      questionId: q.id,
      selectedAnswer: selectedAnswer as QuizQuestion["correctAnswer"],
      correctAnswer: q.correctAnswer,
      topicTag: q.topicTag,
      isCorrect: correct,
    };
  });
  const score = items.filter((item) => item.isCorrect).length;
  return {
    id: randomUUID(),
    quizId: quiz.id,
    quizTitle: quiz.title,
    documentId: quiz.documentId,
    submittedAt: new Date().toISOString(),
    totalQuestions: items.length,
    score,
    percentage: Math.round((100 * score) / items.length),
    items,
    topicBreakdown: topics,
  };
}

export interface CardReview {
  deckId: string;
  cardId: string;
  rating: "hard" | "good" | "easy";
  at: number;
  due: number;
}

export function reviewCard(
  deckId: string,
  cardId: string,
  rating: CardReview["rating"],
  at = Date.now(),
) {
  const ws = currentWorkspace();
  const reviews = (ws.data.reviews ??= []);
  const last = reviews.find((r) => r.deckId === deckId && r.cardId === cardId);
  if (last && last.due > at) return last;
  const interval = last ? Math.max(86400000, last.due - last.at) : 86400000;
  const next =
    rating === "hard"
      ? 600000
      : Math.min(31536000000, interval * (rating === "easy" ? 3 : 2));
  const record = { deckId, cardId, rating, at, due: at + next };
  reviews.unshift(record);
  ws.dirty = true;
  return record;
}
