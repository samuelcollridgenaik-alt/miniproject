import { useEffect, useState } from "react";
import { FlaskConical } from "lucide-react";
import type { DocumentMeta } from "../types.js";
import { apiJson } from "../lib/api.js";
import { PageHeading, StatusMessage } from "./ui/Primitives.js";

interface Run {
  id: string;
  question: string;
  at: string;
  expectedRank: number | null;
  passages: { citation: string; excerpt: string; similarity: number }[];
}
export function EvaluationView({ documents }: { documents: DocumentMeta[] }) {
  const [question, setQuestion] = useState("");
  const [doc, setDoc] = useState("");
  const [page, setPage] = useState("");
  const [runs, setRuns] = useState<Run[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    apiJson<{ runs: Run[] }>("/api/evaluation/runs")
      .then((data) => {
        if (active) setRuns(data.runs);
      })
      .catch(() => {
        if (active) setError("Could not load earlier evaluations.");
      });
    return () => {
      active = false;
    };
  }, []);
  async function evaluate() {
    setBusy(true);
    setError("");
    try {
      const run = await apiJson<Run>("/api/evaluation/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question,
          documentId: doc,
          page: page ? Number(page) : null,
        }),
      });
      setRuns((previous) => [run, ...previous]);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Evaluation failed. Please retry.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="ui-page">
      <section className="ui-panel">
        <PageHeading
          icon={FlaskConical}
          title="Retrieval evaluation"
          description="Check whether a question retrieves the document and page you expect among the first five passages."
        />
        <form
          className="grid gap-3 mt-4"
          onSubmit={(e) => {
            e.preventDefault();
            void evaluate();
          }}
        >
          <label htmlFor="eval-question">Question</label>
          <input
            id="eval-question"
            className="ui-field"
            required
            maxLength={2000}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <label htmlFor="eval-document">Expected document</label>
          <select
            id="eval-document"
            className="ui-field"
            required
            value={doc}
            onChange={(e) => setDoc(e.target.value)}
          >
            <option value="">Select a document</option>
            {documents.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title}
              </option>
            ))}
          </select>
          <label htmlFor="eval-page">Expected page or slide (optional)</label>
          <input
            id="eval-page"
            type="number"
            min={1}
            max={300}
            value={page}
            onChange={(e) => setPage(e.target.value)}
            className="ui-field"
          />
          <button
            className="ui-button"
            disabled={busy || !doc || !question.trim()}
          >
            {busy ? "Evaluating…" : "Run evaluation"}
          </button>
        </form>
        {error && <StatusMessage tone="error">{error}</StatusMessage>}
        {!documents.length && (
          <p className="text-muted mt-3">
            Add a document in your vault to evaluate retrieval.
          </p>
        )}
      </section>
      {runs.map((run) => (
        <section className="ui-panel" key={run.id}>
          <h2 className="font-semibold">{run.question}</h2>
          <p>
            {run.expectedRank
              ? `Expected source ranked #${run.expectedRank}`
              : "Expected source missed the top five"}
          </p>
          {run.passages.map((p, i) => (
            <details key={i}>
              <summary>
                #{i + 1} {p.citation} · similarity {p.similarity.toFixed(2)}
              </summary>
              <blockquote>{p.excerpt}</blockquote>
            </details>
          ))}
        </section>
      ))}
    </main>
  );
}
