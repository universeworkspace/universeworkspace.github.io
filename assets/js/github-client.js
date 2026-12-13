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

  function renderConnection() {
    const header = document.querySelector("header");
    if (!header) return;
    let host = document.getElementById("githubConnection");
    if (!host) {
      host = element("div", { id: "githubConnection", className: "uw-github-connection" });
    }
    // Keep connection controls in a separate centered row below the site header.
    // The wrapper supplies a full-width background; its contents align to the page container.
    let row = document.getElementById("githubConnectionRow");
    if (!row) {
      row = element("div", { id: "githubConnectionRow", className: "uw-github-row" });
    }
    if (row.parentElement !== header.parentElement || row.previousElementSibling !== header) {
      header.insertAdjacentElement("afterend", row);
    }
    if (host.parentElement !== row) row.appendChild(host);
    host.replaceChildren();
    const label = element("span", { className: "uw-github-label" },
      state.user ? ("GitHub: " + (state.user.name || state.user.login)) : "GitHub not connected");
    host.appendChild(label);

    if (!state.user) {
      const connect = element("a", { className: "btn primary", href: API + "/auth/github" }, "Connect GitHub");
      host.appendChild(connect);
      return;
    }

    if (state.repositories.length) {
      const select = element("select", { className: "uw-github-repository", "aria-label": "GitHub repository" });
      state.repositories.forEach(repo => {
        const option = element("option", { value: repo.full_name },
          repo.full_name + (repo.private ? " · Private" : " · Public"));
        select.appendChild(option);
      });
      select.value = state.selectedRepository || "";
      select.disabled = repositoryChangeInProgress || activeWrites > 0;
      select.addEventListener("change", async () => {
        if (repositoryChangeInProgress || activeWrites > 0) { select.value = state.selectedRepository || ""; return; }
        ++initializationSequence;
        repositoryChangeInProgress = true;
        select.disabled = true;
        const requestedRepository = select.value;
        try {
          const result = await request("/api/select-repository", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ full_name: requestedRepository })
          });
          state.selectedRepository = result.selectedRepository;
          renderConnection();
          document.dispatchEvent(new CustomEvent("uw:repository-changed", { detail: state }));
        } catch (error) {
          alert(window.UWI18n ? window.UWI18n.t(error.message) : error.message);
          select.value = state.selectedRepository || "";
        } finally {
          repositoryChangeInProgress = false;
          renderConnection();
        }
      });
      host.appendChild(select);
    } else {
      const install = element("a", { className: "btn", href: API + "/auth/github/install" }, "Install GitHub App");
      host.appendChild(install);
    }

    const refresh = element("button", { className: "btn", type: "button" }, "Refresh");
    refresh.disabled = repositoryChangeInProgress;
    refresh.addEventListener("click", initialize);
    host.appendChild(refresh);
    const signOut = element("button", { className: "btn", type: "button" }, "Sign out");
    signOut.disabled = repositoryChangeInProgress || activeWrites > 0;
    signOut.addEventListener("click", async () => {
      if (repositoryChangeInProgress || activeWrites > 0) return;
      ++initializationSequence;
      try { await request("/auth/logout", { method: "POST" }); }
      catch (error) { console.error(error); }
      state.user = null; state.repositories = []; state.selectedRepository = null; state.ready = false;
      renderConnection();
      document.dispatchEvent(new CustomEvent("uw:github-state-changed", { detail: state }));
    });
    host.appendChild(signOut);
  }

  async function initialize() {
    const requestId = ++initializationSequence;
    try {
      const me = await request("/api/me");
      if (requestId !== initializationSequence) return state;
      state.user = me.user || null;
      state.selectedRepository = me.selectedRepository || null;
      state.repositories = [];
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

  window.UWGitHub = { state, initialize, listDocuments, readDocument, saveDocument };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize);
  else initialize();
})();
