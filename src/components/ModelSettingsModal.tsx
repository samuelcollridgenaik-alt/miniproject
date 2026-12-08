import { useState } from "react";
import { X } from "lucide-react";
import { useOverlayFocus } from "../hooks/useOverlayFocus.js";
import type { LLMProviderId, ProviderDiagnostic } from "../types.js";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  activeProvider: LLMProviderId;
  onSelectProvider: (provider: LLMProviderId) => void;
  providers: ProviderDiagnostic[];
  onRefreshDiagnostics: () => Promise<void>;
}

export function ModelSettingsModal(props: Props) {
  const overlay = useOverlayFocus(props.isOpen, props.onClose);
  const [refreshing, setRefreshing] = useState(false);
  if (!props.isOpen) return null;

  async function refresh() {
    setRefreshing(true);
    try {
      await props.onRefreshDiagnostics();
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div ref={overlay} role="dialog" aria-modal="true" aria-label="Model settings" className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="ui-dialog-panel grid w-full max-w-lg gap-4 rounded-xl border border-default bg-surface p-6 text-primary">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Model settings</h2>
          <button type="button" aria-label="Close model settings" onClick={props.onClose}><X /></button>
        </div>
        <fieldset className="grid gap-3">
          <legend className="mb-2 text-sm text-muted">Preferred tutor model</legend>
          {props.providers.map((provider) => (
            <label key={provider.id} className="flex items-center gap-2 rounded-md border border-default p-2 text-sm">
              <input type="radio" name="provider" checked={props.activeProvider === provider.id} disabled={provider.status !== "online"} onChange={() => props.onSelectProvider(provider.id)} />
              <span className="flex-1">{provider.name}</span>
              <span className="text-muted">{provider.status}</span>
            </label>
          ))}
        </fieldset>
        {!props.providers.length && <p className="text-sm text-muted">Provider status is unavailable.</p>}
        <button type="button" className="justify-self-start text-sm text-accent underline" disabled={refreshing} onClick={() => void refresh()}>
          {refreshing ? "Checking providers…" : "Refresh provider status"}
        </button>
      </div>
    </div>
  );
}
