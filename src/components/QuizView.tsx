import { sessionFetch } from "../lib/sessionFetch.js";
import { PageHeading } from "./ui/Primitives.js";
import { apiJson } from "../lib/api.js";
import { LoadingState, StatusMessage } from "./ui/Primitives.js";
import React, { useState, useEffect } from "react";
import {
  DocumentMeta,
  QuizQuestionData,
  QuizAttemptData,
  LLMProviderId,
} from "../types.js";
import {
  HelpCircle,
  CheckCircle2,
  XCircle,
  RotateCcw,
  Award,
  ChevronRight,
  Bookmark,
  Check,
  Sparkles,
  ArrowRight,
  Zap,
  Play,
  Settings2,
} from "lucide-react";

interface QuizViewProps {
  documents: DocumentMeta[];
  onQuizCompleted: () => void;
  onOpenModelSettings?: () => void;
}

export const QuizView: React.FC<QuizViewProps> = ({
  documents,
  onQuizCompleted,
  onOpenModelSettings,
}) => {
  const [selectedDocId, setSelectedDocId] = useState<string>("");
  const [questionCount, setQuestionCount] = useState<number>(5);
  const [loadingLabel, setLoadingLabel] = useState(
    "Preparing assessment questions…",
  );
  const [loading, setLoading] = useState(false);
  const [questions, setQuestions] = useState<QuizQuestionData[]>([]);
  const [userAnswers, setUserAnswers] = useState<
    Record<string, "A" | "B" | "C" | "D">
  >({});
  const [savedToServer, setSavedToServer] = useState(false);
  const [submittedAttempt, setSubmittedAttempt] =
    useState<QuizAttemptData | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);

  const [quizId, setQuizId] = useState("");
  const [history, setHistory] = useState<{id: string; title: string; createdAt: string}[]>([]);
  useEffect(() => {
    let active = true;
    apiJson<{quizzes: typeof history}>("/api/quizzes").then(r => { if (active) setHistory(r.quizzes); })
      .catch(() => { if (active) setInfoNotice("Could not load quiz history."); });
    return () => { active = false; };
  }, [quizId]);
  async function openQuiz(id: string) {
    try {
      const data = await apiJson<{questions: QuizQuestionData[]; attempt: QuizAttemptData | null}>(`/api/quizzes/${id}`);
      setQuestions(data.questions); setQuizId(id); setSubmittedAttempt(data.attempt); setSavedToServer(Boolean(data.attempt));
      setUserAnswers(Object.fromEntries((data.attempt?.items ?? []).map(i => [i.questionId, i.selectedAnswer])));
    } catch { setInfoNotice("Could not open this quiz. Please retry."); }
  }

  const handleGenerateQuiz = async () => {
    setLoadingLabel("Preparing assessment questions…");
    setLoading(true);
    setInfoNotice(null);
    setSubmittedAttempt(null);
    setUserAnswers({});

    const preferredProvider =
      localStorage.getItem("cognify_preferred_provider") || "";

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (preferredProvider)
        headers["x-preferred-provider"] = preferredProvider;

      const res = await sessionFetch("/api/study/quiz", {
        method: "POST",
        headers,
        body: JSON.stringify({
          documentId: selectedDocId || undefined,
          count: questionCount,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success || !Array.isArray(data.data) || !data.data.length)
        throw new Error(data.error || "No quiz questions were generated.");
      setQuizId(data.quizId);
      setQuestions(data.data);
      setInfoNotice(`Generated ${data.data.length} question${data.data.length === 1 ? "" : "s"}. Offline questions test recall from your notes; review the source for context.`);
    } catch (err: any) {
      setInfoNotice(err.message || "Could not generate a quiz. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleSelectOption = (
    questionId: string,
    optionKey: "A" | "B" | "C" | "D",
  ) => {
    if (submittedAttempt) return; // Locked once submitted
    setUserAnswers((prev) => ({ ...prev, [questionId]: optionKey }));
  };

  const handleSubmitQuiz = async () => {
    if (!questions.length || questions.some(q => !userAnswers[q.id])) {
      setInfoNotice(
        "Answer each question before submitting. Unanswered questions are never automatically assigned an option.",
      );
      return;
    }

    setLoadingLabel("Saving assessment results…");
    setLoading(true);
    setInfoNotice(null);

    try {
      const res = await sessionFetch("/api/quiz/submit", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({quizId, answers: userAnswers}),
      });
      const data = await res.json();
      if (!res.ok || !data.success || !data.data)
        throw new Error("Results could not be saved.");
      setQuestions(data.questions);
      setSubmittedAttempt(data.data);
      setSavedToServer(true);
      onQuizCompleted();
    } catch {
      setInfoNotice("Your answers are still here. Retry submitting to receive your score.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="ui-page">
      {/* Quiz Configuration Bar (Google Forms / NotebookLM style) */}
      <div className="bg-surface rounded-2xl border border-default p-6  transition-colors">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <PageHeading
            icon={Award}
            title="Adaptive Quizzer"
            description="Generate an assessment from your notes and revisit completed attempts."
          />

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Course context"
              value={selectedDocId}
              onChange={(e) => setSelectedDocId(e.target.value)}
              className="ui-field bg-subtle border border-default text-xs text-primary rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 font-medium"
            >
              <option value="">Most recent document</option>
              {documents.map((doc) => (
                <option key={doc.id} value={doc.id}>
                  {doc.title}
                </option>
              ))}
            </select>

            <select
              aria-label="Question count"
              value={questionCount}
              onChange={(e) => setQuestionCount(parseInt(e.target.value, 10))}
              className="ui-field bg-subtle border border-default text-xs text-primary rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 font-medium"
            >
              <option value={3}>3 Questions</option>
              <option value={5}>5 Questions</option>
              <option value={8}>8 Questions</option>
            </select>

            <button
              onClick={handleGenerateQuiz}
              disabled={loading}
              className="ui-control px-4 py-2 bg-accent-solid hover:bg-accent-hover disabled:bg-elevated text-on-accent rounded-lg text-xs font-semibold flex items-center gap-1.5 transition"
            >
              <RotateCcw
                className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              />
              <span>{loading ? "Generating..." : "Generate New Quiz"}</span>
            </button>
          </div>
        </div>

        {infoNotice && (
          <div
            role="status"
            className="mt-4 p-3 bg-accent-soft border border-accent text-xs text-accent rounded-xl flex items-center justify-between gap-2"
          >
            <span>{infoNotice}</span>
            {onOpenModelSettings && (
              <button
                onClick={onOpenModelSettings}
                className="ui-control underline font-semibold hover:text-accent shrink-0"
              >
                Model Settings
              </button>
            )}
          </div>
        )}
      </div>

      {loading && <LoadingState label={loadingLabel} />}

      {/* QUIZ SCORE BANNER (When Submitted) */}
      {submittedAttempt && (
        <div className="bg-surface border border-accent rounded-2xl p-6 ">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-xs text-muted">
                <span className="font-semibold text-accent">
                  Assessment Completed
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {savedToServer
                    ? "Learning analytics updated"
                    : "Local result only"}
                </span>
              </div>
              <h2 className="text-2xl font-bold text-primary mt-1">
                Score: {submittedAttempt.score} /{" "}
                {submittedAttempt.totalQuestions} ({submittedAttempt.percentage}
                %)
              </h2>
              <p className="text-xs text-secondary text-muted mt-0.5">
                {savedToServer
                  ? "Results saved to learning analytics."
                  : "Results are not saved to the server."}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {Object.entries(submittedAttempt.topicBreakdown).map(
                ([topic, stat]) => (
                  <div
                    key={topic}
                    className="bg-subtle border border-default rounded-xl px-3.5 py-2 text-xs"
                  >
                    <div className="text-[11px] text-muted font-medium">
                      {topic}
                    </div>
                    <div className="font-bold text-primary">
                      {stat.correct}/{stat.total} ({stat.percentage}%)
                    </div>
                  </div>
                ),
              )}
            </div>
          </div>
        </div>
      )}

      {submittedAttempt && !savedToServer && (
        <StatusMessage
          action={
            <button
              className="ui-control ui-button"
              disabled={loading}
              onClick={handleSubmitQuiz}
            >
              Retry saving results
            </button>
          }
        >
          Your answers and local score are retained in this view.
        </StatusMessage>
      )}
      {/* QUESTIONS LIST (Google Forms Layout) */}
      {!loading && questions.length > 0 && (
        <div className="space-y-4">
          {questions.map((q, idx) => {
            const isAnswered = !!userAnswers[q.id];
            const isSubmitted = !!submittedAttempt;
            const isCorrect =
              isSubmitted && userAnswers[q.id] === q.correctAnswer;

            return (
              <div
                key={q.id}
                className={`bg-surface rounded-2xl border p-6 transition-all  ${
                  isSubmitted
                    ? isCorrect
                      ? "border-success bg-success-soft"
                      : "border-danger bg-danger-soft"
                    : "border-default"
                }`}
              >
                {/* Header with clean unboxed metadata */}
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="flex items-center gap-2 text-xs text-muted">
                    <span className="w-5 h-5 rounded-md bg-subtle flex items-center justify-center font-bold text-secondary text-primary text-[11px]">
                      {idx + 1}
                    </span>
                    <span className="font-semibold text-secondary text-primary">
                      {q.topicTag}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="uppercase text-[10px] font-mono">
                      {q.difficulty}
                    </span>
                  </div>

                  {isSubmitted && (
                    <div>
                      {isCorrect ? (
                        <span className="flex items-center gap-1 text-xs font-bold text-success">
                          <CheckCircle2 className="w-4 h-4" /> Correct
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 text-xs font-bold text-danger">
                          <XCircle className="w-4 h-4" /> Incorrect
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Question Text */}
                <h2 className="text-sm font-semibold text-primary mb-4 leading-relaxed">
                  {q.question}
                </h2>

                {/* Options Grid */}
                <div
                  className="space-y-2 mb-4"
                  role="radiogroup"
                  aria-label={q.question}
                  onKeyDown={(e) => {
                    if (
                      submittedAttempt ||
                      ![
                        "ArrowDown",
                        "ArrowUp",
                        "ArrowLeft",
                        "ArrowRight",
                        "Home",
                        "End",
                      ].includes(e.key)
                    )
                      return;
                    e.preventDefault();
                    const radios = Array.from(
                      e.currentTarget.querySelectorAll<HTMLButtonElement>(
                        "[role=radio]",
                      ),
                    );
                    const focused = radios.indexOf(
                      document.activeElement as HTMLButtonElement,
                    );
                    const index =
                      focused >= 0
                        ? focused
                        : q.options.findIndex(
                            (option) => option.key === userAnswers[q.id],
                          );
                    const next =
                      e.key === "Home"
                        ? 0
                        : e.key === "End"
                          ? q.options.length - 1
                          : (index +
                              (["ArrowDown", "ArrowRight"].includes(e.key)
                                ? 1
                                : q.options.length - 1)) %
                            q.options.length;
                    handleSelectOption(q.id, q.options[next].key);
                    e.currentTarget
                      .querySelectorAll<HTMLButtonElement>("[role=radio]")
                      [next]?.focus();
                  }}
                >
                  {q.options.map((opt) => {
                    const isSelected = userAnswers[q.id] === opt.key;
                    const isCorrectAnswer = opt.key === q.correctAnswer;

                    let optionBorder =
                      "border-default hover:border-default hover:border-default";
                    let optionBg = "bg-surface bg-subtle";

                    if (isSubmitted) {
                      if (isCorrectAnswer) {
                        optionBorder = "border-success";
                        optionBg = "bg-success-soft text-success font-medium";
                      } else if (isSelected && !isCorrectAnswer) {
                        optionBorder = "border-danger";
                        optionBg = "bg-danger-soft text-danger";
                      }
                    } else if (isSelected) {
                      optionBorder = "border-accent";
                      optionBg = "bg-accent-soft text-accent";
                    }

                    return (
                      <button
                        key={opt.key}
                        role="radio"
                        aria-checked={isSelected}
                        aria-label={`${opt.key}. ${opt.text}`}
                        tabIndex={
                          isSelected ||
                          (!userAnswers[q.id] && opt.key === q.options[0].key)
                            ? 0
                            : -1
                        }
                        type="button"
                        onClick={() => handleSelectOption(q.id, opt.key)}
                        disabled={isSubmitted}
                        className={`ui-control w-full text-left p-3.5 rounded-xl border transition flex items-start gap-3 ${optionBorder} ${optionBg}`}
                      >
                        <span
                          className={`w-5 h-5 rounded-full border text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5 ${
                            isSelected
                              ? "border-accent bg-accent-solid text-on-accent"
                              : "border-default text-secondary text-muted"
                          }`}
                        >
                          {opt.key}
                        </span>
                        <span className="text-xs leading-relaxed flex-1 text-primary">
                          {opt.text}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Explanation & Citation (Upon Submission) */}
                {isSubmitted && (
                  <div className="pt-3 border-t border-default text-xs text-secondary text-muted space-y-1">
                    <p>
                      <strong className="text-primary">Explanation:</strong>{" "}
                      {q.explanation}
                    </p>
                    {q.citation && (
                      <p className="text-[11px] text-muted">
                        Citation: {q.citation}
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {/* Submit Action Bar */}
          {!submittedAttempt && (
            <div className="flex items-center justify-between pt-2">
              <span className="text-xs text-muted">
                Answered {Object.keys(userAnswers).length} of {questions.length}{" "}
                questions
              </span>
              <button
                type="button"
                onClick={handleSubmitQuiz}
                disabled={loading}
                className="ui-control px-6 py-2.5 bg-accent-solid hover:bg-accent-hover text-on-accent font-semibold text-xs rounded-xl transition flex items-center gap-2"
              >
                <span>Submit & View Mastery</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}

      {!questions.length && <section className="rounded-xl border border-default p-4">
        <h2 className="font-semibold">Saved quizzes</h2>
        {!history.length && <p className="text-muted">Generate a quiz from your notes to start practicing.</p>}
        {history.map(q => <button key={q.id} className="ui-button block" onClick={() => void openQuiz(q.id)}>{q.title} · {new Date(q.createdAt).toLocaleDateString()}</button>)}
      </section>}
    </div>
  );
};
