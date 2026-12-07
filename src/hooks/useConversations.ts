import { useEffect, useState, useRef } from "react";
import type { GroundedAnswerData } from "../types.js";
export interface ChatTurn {
  id: string;
  question: string;
  answer?: GroundedAnswerData;
  error?: string;
}
export interface Conversation {
  id: string;
  title: string;
  updatedAt: number;
  draft: string;
  documentId: string;
  mode: "kid" | "scholar";
  turns: ChatTurn[];
}
export const newConversation = (): Conversation => ({
  id: crypto.randomUUID(),
  title: "New conversation",
  updatedAt: Date.now(),
  draft: "",
  documentId: "",
  mode: "kid",
  turns: [],
});
export interface Workspace {
  conversations: Conversation[];
  open: string[];
  active: string;
}
function initial(): Workspace {
  const c = newConversation();
  return { conversations: [c], open: [c.id], active: c.id };
}
export function loadWorkspace(
  key: string,
  storage: Pick<Storage, "getItem"> = localStorage,
): Workspace {
  try {
    const value = JSON.parse(storage.getItem(key) || "null");
    if (
      value &&
      Array.isArray(value.conversations) &&
      value.conversations.length &&
      value.conversations.every(
        (c: Conversation) =>
          typeof c.id === "string" &&
          typeof c.title === "string" &&
          typeof c.draft === "string" &&
          typeof c.documentId === "string" &&
          Number.isFinite(c.updatedAt) &&
          (c.mode === "kid" || c.mode === "scholar") &&
          Array.isArray(c.turns) &&
          c.turns.every(
            (t) =>
              t &&
              typeof t.id === "string" &&
              typeof t.question === "string" &&
              (!t.answer ||
                (typeof t.answer.answer === "string" &&
                  Array.isArray(t.answer.citations))),
          ),
      ) &&
      Array.isArray(value.open)
    ) {
      const ids = new Set(value.conversations.map((c: Conversation) => c.id));
      const open = [
        ...new Set<string>(value.open.filter((id: string) => ids.has(id))),
      ];
      const active = ids.has(value.active)
        ? value.active
        : value.conversations[0].id;
      if (!open.includes(active)) open.push(active);
      return {
        ...value,
        open: open.length ? open : [value.conversations[0].id],
        active,
      };
    }
  } catch {
    /* Invalid or unavailable local storage starts a clean workspace. */
  }
  return initial();
}
export function closeWorkspace(w: Workspace, id: string): Workspace {
  const open = w.open.filter((x) => x !== id);
  if (!open.length) {
    const c = newConversation();
    return {
      conversations: [c, ...w.conversations],
      open: [c.id],
      active: c.id,
    };
  }
  return {
    ...w,
    open,
    active: w.active === id ? open[open.length - 1] : w.active,
  };
}
export function useConversations(userId: string) {
  const key = `cognify_workspace_v1_${userId}`;
  const [workspace, setWorkspace] = useState(initial);
  const [ready, setReady] = useState(false);
  const [storageError, setStorageError] = useState("");
  const [reloadCount, setReloadCount] = useState(0);
  const saved = useRef<Workspace | null>(null);
  const latest = useRef<Workspace | null>(null);
  const version = useRef(0);
  const writing = useRef(false);
  const mounted = useRef(false);
  const headers = {"Content-Type":"application/json","X-Workspace-Owner":userId};

  async function flush() {
    if (writing.current || !ready) return;
    writing.current = true;
    try {
      while (mounted.current && latest.current && latest.current !== saved.current) {
        const value = latest.current;
        const response = await fetch("/api/workspace/chat",{method:"PUT",headers,body:JSON.stringify({version:version.current,value})});
        if (!response.ok) throw Error(response.status === 409 ? "Another workspace change occurred. Retry saving or reload saved conversations." : "Conversation changes could not be saved.");
        version.current = (await response.json()).version;
        saved.current = value;
        if (mounted.current) setStorageError("");
      }
    } catch (error) {if (mounted.current) setStorageError(error instanceof Error ? error.message : "Save failed.");}
    finally {writing.current = false;}
  }

  useEffect(() => {
    mounted.current = true;
    let active = true;
    setReady(false);
    fetch("/api/workspace/chat",{headers}).then(async r => {
      if (!r.ok) throw Error();
      const record = await r.json();
      if (!active) return;
      const value = record.value
        ? loadWorkspace(key,{getItem:() => JSON.stringify(record.value)})
        : loadWorkspace(key);
      version.current = record.version;
      saved.current = record.value ? value : null;
      latest.current = value;
      setWorkspace(value); setReady(true); setStorageError("");
    }).catch(() => {if(active) setStorageError("Conversation history could not be loaded.");});
    return () => {active = false; mounted.current = false;};
  }, [userId,reloadCount]);
  useEffect(() => {
    if (!ready) return;
    latest.current = workspace;
    void flush();
  }, [workspace,ready]);
  const update = (
    id: string,
    patch: Partial<Conversation> | ((c: Conversation) => Partial<Conversation>),
  ) =>
    setWorkspace((w) => ({
      ...w,
      conversations: w.conversations.map((c) =>
        c.id === id
          ? { ...c, ...(typeof patch === "function" ? patch(c) : patch) }
          : c,
      ),
    }));
  const select = (id: string) =>
    setWorkspace((w) => ({
      ...w,
      active: id,
      open: w.open.includes(id) ? w.open : [...w.open, id],
    }));
  const create = (draft = "") => {
    const c = { ...newConversation(), draft };
    setWorkspace((w) => ({
      conversations: [c, ...w.conversations],
      open: [...w.open, c.id],
      active: c.id,
    }));
  };
  const close = (id: string) => setWorkspace((w) => closeWorkspace(w, id));
  const remove = (id: string) =>
    setWorkspace((w) => {
      const conversations = w.conversations.filter((c) => c.id !== id);
      if (!conversations.length) return initial();
      const open = w.open.filter((x) => x !== id);
      return {
        conversations,
        open: open.length ? open : [conversations[0].id],
        active: w.active === id ? open[0] || conversations[0].id : w.active,
      };
    });
  return {
    ...workspace,
    current: workspace.conversations.find((c) => c.id === workspace.active)!,
    storageError, ready, retry: () => ready ? void flush() : setReloadCount(n => n+1),
    reload: () => setReloadCount(n => n+1),
    update,
    select,
    create,
    close,
    remove,
  };
}
