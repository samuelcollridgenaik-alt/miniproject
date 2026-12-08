import { useEffect, useState } from "react";
import { apiJson } from "../lib/api.js";

interface Timer {
  mode: "work" | "break";
  remaining: number;
  started: number | null;
  completed: number;
}
export function PomodoroTimer({ compact = false }: { compact?: boolean }) {
  const [timer, setTimer] = useState<Timer>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [deadline, setDeadline] = useState(0);
  const [now, setNow] = useState(Date.now);
  async function action(name: string) {
    setBusy(true);
    try {
      const result = await apiJson<Timer>("/api/focus/" + name, {
        method: "POST",
      });
      const time = Date.now();
      setNow(time);
      setDeadline(time + result.remaining * 1000);
      setTimer(result);
      setError("");
    } catch {
      setError("Timer unavailable");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void action("state");
  }, []);
  useEffect(() => {
    if (!timer?.started || error) return;
    const id = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= deadline) {
        clearInterval(id);
        void action("state");
      }
    }, 500);
    return () => clearInterval(id);
  }, [timer, deadline, error]);
  const seconds = timer?.started
    ? Math.max(0, Math.ceil((deadline - now) / 1000))
    : (timer?.remaining ?? 1500);
  return (
    <div className="flex items-center gap-2 text-xs">
      {error ? (
        <button onClick={() => void action("state")}>{error} · Retry</button>
      ) : (
        <>
          <span
            aria-label={timer?.mode === "break" ? "Break timer" : "Focus timer"}
          >
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
          </span>
          <button
            disabled={!timer || busy}
            onClick={() => void action(timer?.started ? "pause" : "start")}
          >
            {timer?.started
              ? "Pause"
              : timer?.mode === "break"
                ? "Start break"
                : "Focus"}
          </button>
          {(!compact || timer?.started || timer?.remaining !== 1500) && (
            <button disabled={busy} onClick={() => void action("reset")}>
              Reset
            </button>
          )}
        </>
      )}
    </div>
  );
}
