import {ServiceDesk} from "./components/ServiceDesk.js";
import { sessionFetch,setDisplayedAccount } from "./lib/sessionFetch.js";
import React, { useEffect, useState, useLayoutEffect } from "react";
import { NavTabId } from "./components/NotionSidebar.js";
import { CommandPalette } from "./components/CommandPalette.js";
import { LoginPage, hasEmailAction } from "./components/LoginPage.js";
import { EvaluationView } from "./components/EvaluationView.js";
import { Workspace } from "./components/Workspace.js";
import { DocumentsView } from "./components/DocumentsView.js";
import { StudyMaterialView } from "./components/StudyMaterialView.js";
import { QuizView } from "./components/QuizView.js";
import { MasteryView } from "./components/MasteryView.js";
import { ComparisonView } from "./components/ComparisonView.js";
import { ReviewView } from "./components/ReviewView.js";
import { StudyPlannerView } from "./components/StudyPlannerView.js";
import { ModelSettingsModal } from "./components/ModelSettingsModal.js";
import {
  DocumentMeta,
  LLMProviderId,
  ProviderDiagnostic,
  UserProfile,
} from "./types.js";

export default function App() {
  const [quickAsk, setQuickAsk] = useState<{ text: string; id: number } | null>(
    null,
  );
  const [activeTab, setActiveTab] = useState<NavTabId>("tutor");
  const [providerData, setProviderData] = useState<{ owner: string; values: ProviderDiagnostic[] }>();
  const [documentData, setDocumentData] = useState<{ owner: string; values: DocumentMeta[] }>();
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const accountId = currentUser?.id;
  useLayoutEffect(() => {setDisplayedAccount(accountId);}, [accountId]);
  const providers = accountId && providerData?.owner === accountId ? providerData.values : [];
  const documents = accountId && documentData?.owner === accountId ? documentData.values : [];
  const [handlingEmail, setHandlingEmail] = useState(hasEmailAction);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [isModelSettingsOpen, setIsModelSettingsOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [activeProvider, setActiveProvider] = useState<LLMProviderId>("cognify-curriculum");
  const [theme, setTheme] = useState<"light" | "dark">("dark");
  const [needsOnboarding,setNeedsOnboarding] = useState(false);
  const [settingsError,setSettingsError] = useState("");
  async function savePreferences(patch: object) {
    const response = await sessionFetch("/api/workspace/preferences",{method:"PATCH",headers:{"Content-Type":"application/json","X-Workspace-Owner":accountId ?? ""},body:JSON.stringify(patch)});
    if (!response.ok) {setSettingsError("Could not save preferences. Please retry."); return false;}
    setSettingsError(""); return true;
  }
  const [loadingInitial, setLoadingInitial] = useState(!hasEmailAction);

  useEffect(() => {
    const openSearch = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setIsSearchOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", openSearch);
    return () => window.removeEventListener("keydown", openSearch);
  }, []);

  // Handle Theme switching
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }

  }, [theme]);

  const toggleTheme = async () => {
    const next = theme === "dark" ? "light" : "dark";
    if (await savePreferences({theme:next})) setTheme(next);
  };
  const fetchDiagnostics = async () => {
    if (!accountId) return;
    try {
      const response = await sessionFetch("/api/diagnostics");
      const data = await response.json();
      if (response.ok && data.user?.id === accountId) setProviderData({ owner: accountId, values: data.providers || [] });
    } catch {
      setProviderData((value) => value?.owner === accountId ? undefined : value);
    }
  };

  const fetchDocuments = async () => {
    if (!accountId) return;
    try {
      const response = await sessionFetch("/api/documents");
      const data = await response.json();
      if (response.ok && data.accountId === accountId) setDocumentData({ owner: accountId, values: data.documents || [] });
    } catch {
      setDocumentData((value) => value?.owner === accountId ? undefined : value);
    }
  };

  const handleLogout = () => {
    setCurrentUser(null);
    setProviderData(undefined);
    setDocumentData(undefined);
    setQuickAsk(null);
    setActiveTab("tutor");
    setIsAuthOpen(false);
    setIsSearchOpen(false);
    setIsModelSettingsOpen(false);
  };

  async function verifySession() {
    try {
      const response = await sessionFetch("/api/auth/me");
      if (response.status === 401) handleLogout();
      else if (response.ok) {
        const data = await response.json();
        setCurrentUser(data.user);
      }
    } finally {
      setLoadingInitial(false);
    }
  }

  useEffect(() => {
    for (const key of ["cognify_user_id", "cognify_auth_token", "cognify_gemini_key", "cognify_groq_key"]) {
      try { localStorage.removeItem(key); } catch { /* Storage may be disabled. */ }
    }
    if (handlingEmail) return;
    const checkSession = () => void verifySession().catch(() => undefined);
    checkSession();
    window.addEventListener("focus", checkSession);
    return () => window.removeEventListener("focus", checkSession);
  }, [handlingEmail]);

  useEffect(() => {
    let active = true;
    setNeedsOnboarding(false); setSettingsError("");
    if (accountId) {
      void Promise.all([fetchDiagnostics(), fetchDocuments()]);
      sessionFetch("/api/workspace/settings",{headers:{"X-Workspace-Owner":accountId}}).then(async response => {
        if (!response.ok) throw Error();
        const {preferences} = await response.json();
        if (active) {setTheme(preferences.theme ?? "dark"); setActiveProvider(preferences.provider ?? "cognify-curriculum"); setNeedsOnboarding(!preferences.onboarded);}
      }).catch(() => {if (active) setSettingsError("Could not load settings. Refresh to retry.");});
    }
    return () => {active = false;};
  }, [accountId]);

  if (handlingEmail || (!loadingInitial && !currentUser)) {
    return <LoginPage currentUser={null} onLoginSuccess={(user) => { setCurrentUser(user); setHandlingEmail(false); }} />;
  }

  const handleSelectProvider = async (provider: LLMProviderId) => {
    if (await savePreferences({provider})) setActiveProvider(provider);
  };

  return (
    <div className="application-root">
      {currentUser && settingsError && <div role="alert" className="storage-warning">{settingsError}</div>}
      {currentUser && needsOnboarding && <aside className="flex flex-wrap items-center justify-between gap-2 border-b border-default bg-surface px-4 py-2 text-sm">
        <span>Welcome, {currentUser.name}. Add your first course notes to start a grounded conversation.</span>
        <button className="ui-button" onClick={async () => {setActiveTab("documents"); if(await savePreferences({onboarded:true})) setNeedsOnboarding(false);}}>Open Document Vault</button>
      </aside>}
      {loadingInitial ? (
        <div className="workspace-loading" role="status">
          Opening Cognify workspace…
        </div>
      ) : (
        currentUser && (
          <Workspace
            key={currentUser.id}
            user={currentUser}
            quickAsk={quickAsk}
            activeTab={activeTab}
            onTab={setActiveTab}
            documents={documents}
            providers={providers}
            provider={activeProvider}
            onProvider={handleSelectProvider}
            theme={theme}
            onTheme={toggleTheme}
            onAuth={() => setIsAuthOpen(true)}
            onSearch={() => setIsSearchOpen(true)}
            onSettings={() => setIsModelSettingsOpen(true)}
          >
            {activeTab === "documents" && (
              <DocumentsView
                documents={documents}
                onRefresh={() => fetchDocuments()}
              />
            )}
            {activeTab === "study" && (
              <StudyMaterialView documents={documents} />
            )}
            {activeTab === "quiz" && (
              <QuizView
                documents={documents}
                onQuizCompleted={() => fetchDocuments()}
                onOpenModelSettings={() => setIsModelSettingsOpen(true)}
              />
            )}
            {activeTab === "mastery" && (
              <MasteryView
                onNavigateToPlanner={() => setActiveTab("planner")}
              />
            )}
            {activeTab === "comparison" && (
              <ComparisonView documents={documents} />
            )}
            {activeTab === "evaluation" && <EvaluationView documents={documents} />}
            {activeTab === "review" && <ReviewView documents={documents} />}
            {activeTab === "service" && <ServiceDesk user={currentUser}/>}
            {activeTab === "planner" && <StudyPlannerView />}
          </Workspace>
        )
      )}

      {/* Command Palette (⌘K) */}
      <CommandPalette
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        onNavigate={(tab) => setActiveTab(tab)}
        onQuickAsk={(text) => {
          setQuickAsk({ text, id: Date.now() });
          setActiveTab("tutor");
        }}
      />

      {/* User Management & Profile Modal */}
      {isAuthOpen && (
        <LoginPage
          currentUser={currentUser}
          onLoginSuccess={setCurrentUser}
          onLogout={handleLogout}
          isModal={true}
          onCloseModal={() => setIsAuthOpen(false)}
        />
      )}

      {/* Model & API Key Settings Modal */}
      <ModelSettingsModal
        isOpen={isModelSettingsOpen}
        onClose={() => setIsModelSettingsOpen(false)}
        activeProvider={activeProvider}
        onSelectProvider={handleSelectProvider}
        providers={providers}
        onRefreshDiagnostics={() => fetchDiagnostics()}
      />
    </div>
  );
}
