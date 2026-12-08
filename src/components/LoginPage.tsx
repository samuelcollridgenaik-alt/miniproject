import { useState, type FormEvent } from "react";
import { BrainCircuit, X } from "lucide-react";
import { useOverlayFocus } from "../hooks/useOverlayFocus.js";
import { apiJson } from "../lib/api.js";
import type { UserProfile } from "../types.js";

type Mode = "login" | "register" | "forgot" | "verify" | "reset";

const fragment = new URLSearchParams(typeof window === "undefined" ? "" : window.location.hash.slice(1));
let emailAction: Mode | undefined = fragment.has("verify") ? "verify" : fragment.has("reset") ? "reset" : undefined;
const emailToken = emailAction ? fragment.get(emailAction) : null;
export const hasEmailAction = Boolean(emailToken);
if (emailToken) history.replaceState(null, "", window.location.pathname + window.location.search);

const titles: Record<Mode, string> = {
  login: "Sign in",
  register: "Create an account",
  forgot: "Reset your password",
  verify: "Finish setting up your account",
  reset: "Choose a new password",
};

const inputClass = "w-full rounded-md border border-default bg-surface px-3 py-2 text-primary";
const primaryClass = "rounded-md bg-accent-solid px-4 py-2 font-semibold text-on-accent disabled:opacity-60";
const linkClass = "text-sm text-accent underline underline-offset-4";

interface LoginPageProps {
  currentUser: UserProfile | null;
  onLoginSuccess: (user: UserProfile) => void;
  onLogout?: () => void;
  isModal?: boolean;
  onCloseModal?: () => void;
}

function authRequest<T>(route: string, method: string, body?: object) {
  return apiJson<T>(`/api/auth/${route}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function EmailForm({ onSignedIn }: { onSignedIn: (user: UserProfile) => void }) {
  const [mode, setMode] = useState<Mode>(emailAction ?? "login");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const hasToken = mode === "verify" || mode === "reset";
  const showPassword = mode === "login" || hasToken;

  function navigate(next: Mode) {
    if (next === "login") emailAction = undefined;
    setMode(next);
    setPassword("");
    setStatus("");
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setStatus("");
    try {
      if (mode === "login") {
        const result = await authRequest<{ user: UserProfile }>("login", "POST", { email, password });
        onSignedIn(result.user);
      } else if (hasToken) {
        const body = mode === "verify" ? { token: emailToken, name, password } : { token: emailToken, password };
        await authRequest(mode, "POST", body);
        navigate("login");
        setStatus(mode === "verify" ? "Email verified. You can now sign in." : "Password updated. Sign in with your new password.");
      } else {
        await authRequest(mode, "POST", { email });
        setStatus("If your email is eligible, you’ll receive a link shortly. Check your spam folder as well.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The request failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="grid gap-4" onSubmit={submit}>
      {!hasToken && (
        <label htmlFor="auth-email" className="grid gap-1 text-sm">
          Email address
          <input id="auth-email" className={inputClass} type="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} />
        </label>
      )}
      {mode === "verify" && (
        <label className="grid gap-1 text-sm">
          Full name
          <input className={inputClass} autoComplete="name" required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} />
        </label>
      )}
      {showPassword && (
        <label htmlFor="auth-password" className="grid gap-1 text-sm">
          {hasToken ? "New password" : "Password"}
          <input id="auth-password" className={inputClass} type="password" autoComplete={hasToken ? "new-password" : "current-password"} required minLength={hasToken ? 12 : undefined} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} />
          {hasToken && <span className="text-muted">Use at least 12 characters.</span>}
        </label>
      )}
      {error && <p role="alert" className="text-sm text-primary">{error}</p>}
      {status && <p role="status" className="text-sm text-primary">{status}</p>}
      <button className={primaryClass} type="submit" disabled={busy}>
        {busy ? "Submitting…" : mode === "register" || mode === "forgot" ? "Send email link" : titles[mode]}
      </button>
      <div className="flex flex-wrap gap-4">
        {mode === "login" ? (
          <>
            <button type="button" className={linkClass} disabled={busy} onClick={() => navigate("register")}>Create an account</button>
            <button type="button" className={linkClass} disabled={busy} onClick={() => navigate("forgot")}>Forgot password?</button>
          </>
        ) : (
          <button type="button" className={linkClass} disabled={busy} onClick={() => navigate("login")}>Back to sign in</button>
        )}
      </div>
    </form>
  );
}

function AccountForm({ user, onUpdate, onLogout }: {
  user: UserProfile;
  onUpdate: (user: UserProfile) => void;
  onLogout?: () => void;
}) {
  const [name, setName] = useState(user.name);
  const [password, setPassword] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>, action: "save" | "delete" | "logout") {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (action === "save") {
        const result = await authRequest<{ user: UserProfile }>("account", "PATCH", { name });
        onUpdate(result.user);
        setMessage("Changes saved.");
      } else {
        if (action === "delete") {
          await authRequest("account", "DELETE", { password });
          try {
            localStorage.removeItem(`cognify_workspace_v1_${user.id}`);
          } catch {
            // Browser storage may be disabled.
          }
        } else {
          await authRequest("logout", "POST");
        }
        onLogout?.();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The request failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4">
      <p className="break-all text-sm text-muted">{user.email} · {user.role}</p>
      <form className="grid gap-3" onSubmit={(event) => void submit(event, "save")}>
        <label className="grid gap-1 text-sm">
          Display name
          <input className={inputClass} name="name" maxLength={100} required value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <button className={primaryClass} disabled={busy}>Save changes</button>
      </form>
      <form onSubmit={(event) => void submit(event, "logout")}>
        <button className={linkClass} disabled={busy}>Sign out</button>
      </form>
      {deleting ? (
        <form className="grid gap-3 border-t border-default pt-4" onSubmit={(event) => void submit(event, "delete")}>
          <p className="text-sm">Deleting your account permanently removes your saved server workspace and revokes your sessions.</p>
          <label className="grid gap-1 text-sm">
            Confirm your password
            <input className={inputClass} type="password" autoComplete="current-password" required maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} />
          </label>
          <div className="flex gap-4">
            <button className="font-semibold text-danger" disabled={busy}>Permanently delete account</button>
            <button className={linkClass} type="button" disabled={busy} onClick={() => { setDeleting(false); setPassword(""); }}>Cancel</button>
          </div>
        </form>
      ) : (
        <button type="button" className="justify-self-start text-sm text-danger underline" onClick={() => setDeleting(true)}>Delete account</button>
      )}
      {error && <p role="alert" className="text-sm">{error}</p>}
      {message && <p role="status" className="text-sm">{message}</p>}
    </div>
  );
}

export function LoginPage({ currentUser, onLoginSuccess, onLogout, isModal, onCloseModal }: LoginPageProps) {
  const overlayRef = useOverlayFocus(Boolean(isModal), () => onCloseModal?.());
  const Heading = isModal ? "h2" : "h1";
  return (
    <div
      ref={overlayRef}
      role={isModal ? "dialog" : undefined}
      aria-modal={isModal || undefined}
      aria-label={isModal ? "Account settings" : undefined}
      className={isModal ? "fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" : "ui-auth-page"}
    >
      {!isModal && <header className="w-full max-w-md px-3 py-6"><p className="text-sm font-semibold">Cognify AI</p><h2 className="mt-3 text-3xl font-semibold">Study from your own course material.</h2><p className="mt-3 text-muted">Ask questions with source citations, review flashcards and track your progress in a private academic workspace.</p></header>}
      <div className="ui-dialog-panel grid w-full max-w-md gap-5 rounded-xl border border-default bg-surface p-6 text-primary shadow-xl">
        <div className="flex items-center gap-3">
          <BrainCircuit aria-hidden="true" className="text-accent" />
          <Heading className="flex-1 text-lg font-semibold">{isModal ? "Account settings" : "Cognify AI"}</Heading>
          {isModal && <button type="button" aria-label="Close settings" onClick={onCloseModal}><X /></button>}
        </div>
        {currentUser
          ? <AccountForm user={currentUser} onUpdate={onLoginSuccess} onLogout={onLogout} />
          : <EmailForm onSignedIn={onLoginSuccess} />}
      </div>
    </div>
  );
}
