(() => {
  "use strict";

  const API = "https://universeworkspace-auth.jsootv.workers.dev";
  const state = { user: null, repositories: [], selectedRepository: null, ready: false };
  let initializationSequence = 0;
  let repositoryChangeInProgress = false;
  let activeWrites = 0;

  async function request(path, options = {}) {
    const response = await fetch(API + path, {
      credentials: "include",
      ...options,
      headers: { ...(options.headers || {}) }
    });
    let data = {};
    try { data = await response.json(); } catch {}
    if (!response.ok) {
      const error = new Error(data.error || ("GitHub request failed (" + response.status + ")"));
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  function element(tag, attrs = {}, text = "") {
    const node = document.createElement(tag);
    Object.entries(attrs).forEach(([key, value]) => {
      if (key === "className") node.className = value;
      else if (key === "type") node.type = value;
      else node.setAttribute(key, value);
    });
    if (text) node.textContent = text;
    return node;
  }

  function handleSignOutClick() {
    const signOut = document.getElementById("githubSignOut");
    if (!signOut || repositoryChangeInProgress || activeWrites > 0) return;

    signOut.disabled = true;
    ++initializationSequence;
    request("/auth/logout", { method: "POST" })
      .catch(error => console.error(error))
      .finally(() => {
        state.user = null;
        state.repositories = [];
        state.selectedRepository = null;
        state.ready = false;
        renderConnection();
        document.dispatchEvent(new CustomEvent("uw:github-state-changed", { detail: state }));
      });
  }

  function renderConnection(options = {}) {
    const header = document.querySelector("header");
    if (!header) return;

    const t = key => {
      if (window.UWI18n && typeof window.UWI18n.t === "function") return window.UWI18n.t(key);
      if (document.documentElement.lang === "ko") {
        const ko = { "Sign out": "로그아웃", "GitHub not connected": "GitHub 연결 안 됨",
          "Connect GitHub": "GitHub 연결", "Install GitHub App": "GitHub 앱 설치",
          "Refresh": "새로고침", "Private": "비공개", "Public": "공개",
          "GitHub repository": "GitHub 저장소" };
        return ko[key] || key;
      }
      return key;
    };
    const actions = header.querySelector(".uw-header-actions");
    const locale = actions && actions.querySelector(".uw-locale-control");
    const signOut = document.getElementById("githubSignOut");
    const isDocumentPage = ["/create.html", "/edit.html"].includes(window.location.pathname);

    // The sign-out control is static HTML. Update its state without creating or removing it.
    if (signOut && actions && locale) {
      signOut.textContent = t("Sign out");
      signOut.hidden = !state.user;
      signOut.disabled = repositoryChangeInProgress || activeWrites > 0;
    }

    // Repository controls wait until their own data request has completed.
    if (options.accountOnly) return;

    // Repository selection and repository refresh are only relevant to document work pages.
  }

  async function initialize() {
    const requestId = ++initializationSequence;
    try {
      const me = await request("/api/me");
      if (requestId !== initializationSequence) return state;
      state.user = me.user || null;
      state.selectedRepository = me.selectedRepository || null;
      state.repositories = [];

      // Reveal the static account action as soon as authentication is known.
      // Do not wait for the separate repository-list request.
      renderConnection({ accountOnly: true });

      if (me.appInstalled) {
        const result = await request("/api/repositories");
        if (requestId !== initializationSequence) return state;
        state.repositories = result.repositories || [];
      }
      state.ready = Boolean(state.user && state.selectedRepository);
    } catch (error) {
      if (requestId !== initializationSequence) return state;
      if (error.status !== 401) console.error("GitHub connection could not be loaded:", error);
      state.user = null;
      state.repositories = [];
      state.selectedRepository = null;
      state.ready = false;
    }
    if (requestId !== initializationSequence) return state;
    renderConnection();
    document.dispatchEvent(new CustomEvent("uw:github-state-changed", { detail: state }));
    return state;
  }

  async function listDocuments() {
    if (!state.ready) throw new Error("Connect GitHub and select a repository first.");
    return request("/api/documents");
  }

  async function readDocument(path) {
    if (!state.ready) throw new Error("Connect GitHub and select a repository first.");
    return request("/api/document?path=" + encodeURIComponent(path));
  }

  async function saveDocument(path, content, message) {
    if (!state.ready) throw new Error("Connect GitHub and select a repository first.");
    if (repositoryChangeInProgress) throw new Error("Wait for the repository change to finish before saving.");
    activeWrites++;
    renderConnection();
    try {
      return await request("/api/document", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path, content, message: message || "Update " + path })
      });
    } finally {
      activeWrites = Math.max(0, activeWrites - 1);
      renderConnection();
    }
  }

  document.addEventListener("uw:locale-changed", renderConnection);

  const signOutButton = document.getElementById("githubSignOut");
  if (signOutButton) signOutButton.addEventListener("click", handleSignOutClick);

  window.UWGitHub = { state, initialize, listDocuments, readDocument, saveDocument };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize);
  else initialize();
})();
