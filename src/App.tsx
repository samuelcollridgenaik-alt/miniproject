import React, { useEffect, useState } from "react";
import { NavTabId } from "./components/NotionSidebar.js";
import { CommandPalette } from "./components/CommandPalette.js";
import { LoginPage, hasEmailAction } from "./components/LoginPage.js";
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
  const providers = accountId && providerData?.owner === accountId ? providerData.values : [];
  const documents = accountId && documentData?.owner === accountId ? documentData.values : [];
  const [handlingEmail, setHandlingEmail] = useState(hasEmailAction);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [isModelSettingsOpen, setIsModelSettingsOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [activeProvider, setActiveProvider] = useState<LLMProviderId>(() => {
    return (
      (localStorage.getItem("cognify_preferred_provider") as LLMProviderId) ||
      "cognify-curriculum"
    );
  });
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    return (
      (localStorage.getItem("cognify_theme") as "light" | "dark") || "dark"
    );
  });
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
    localStorage.setItem("cognify_theme", theme);
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === "dark" ? "light" : "dark"));
  };

  const fetchDiagnostics = async () => {
    if (!accountId) return;
    try {
      const response = await fetch("/api/diagnostics");
      const data = await response.json();
      if (response.ok && data.user?.id === accountId) setProviderData({ owner: accountId, values: data.providers || [] });
    } catch {
      setProviderData((value) => value?.owner === accountId ? undefined : value);
    }
  };

  const fetchDocuments = async () => {
    if (!accountId) return;
    try {
      const response = await fetch("/api/documents");
      const data = await response.json();
      if (response.ok && data.accountId === accountId) setDocumentData({ owner: accountId, values: data.documents || [] });
    } catch {
      setDocumentData((value) => value?.owner === accountId ? undefined : value);
    }
  };

  const handleSeedSample = async () => {
    const response = await fetch("/api/seed-sample-doc", { method: "POST" });
    if (response.ok) await fetchDocuments();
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
      const response = await fetch("/api/auth/me");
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
    if (accountId) void Promise.all([fetchDiagnostics(), fetchDocuments()]);
  }, [accountId]);

  if (handlingEmail || (!loadingInitial && !currentUser)) {
    return <LoginPage currentUser={null} onLoginSuccess={(user) => { setCurrentUser(user); setHandlingEmail(false); }} />;
  }

  const handleSelectProvider = (provider: LLMProviderId) => {
    setActiveProvider(provider);
    localStorage.setItem("cognify_preferred_provider", provider);
  };

  return (
    <div className="application-root">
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
            onSeed={() => handleSeedSample()}
          >
            {activeTab === "documents" && (
              <DocumentsView
                documents={documents}
                onRefresh={() => fetchDocuments()}
                onSeedSample={() => handleSeedSample()}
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
            {activeTab === "review" && <ReviewView documents={documents} />}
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
