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
    const accountSlot = actions && actions.querySelector(".uw-account-action-slot");
    const isDocumentPage = ["/create.html", "/edit.html"].includes(window.location.pathname);

    // Account actions belong to the global header and stay immediately left of language switching.
    let signOut = document.getElementById("githubSignOut");
    if (state.user && actions && locale && accountSlot) {
      if (!signOut) {
        signOut = element("button", {
          id: "githubSignOut",
          className: "uw-signout-button",
          type: "button"
        }, t("Sign out"));
        signOut.addEventListener("click", async () => {
          if (repositoryChangeInProgress || activeWrites > 0) return;
          signOut.disabled = true;
          ++initializationSequence;
          try { await request("/auth/logout", { method: "POST" }); }
          catch (error) { console.error(error); }
          state.user = null;
          state.repositories = [];
          state.selectedRepository = null;
          state.ready = false;
          renderConnection();
          document.dispatchEvent(new CustomEvent("uw:github-state-changed", { detail: state }));
        });
      }
      signOut.textContent = t("Sign out");
      signOut.disabled = repositoryChangeInProgress || activeWrites > 0;
      if (signOut.parentElement !== accountSlot) accountSlot.appendChild(signOut);
    } else if (signOut) {
      signOut.remove();
    }

    // The account action can be rendered as soon as /api/me resolves.
    // Repository controls wait until their own data request has completed.
    if (options.accountOnly) return;

    // Repository selection and repository refresh are only relevant to document work pages.
    let row = document.getElementById("githubConnectionRow");
    if (!isDocumentPage) {
      if (row) row.remove();
      return;
    }

    let host = document.getElementById("githubConnection");
    if (!host) host = element("div", { id: "githubConnection", className: "uw-github-connection" });
    if (!row) row = element("div", { id: "githubConnectionRow", className: "uw-github-row" });
    if (row.parentElement !== header.parentElement || row.previousElementSibling !== header) {
      header.insertAdjacentElement("afterend", row);
    }
    if (host.parentElement !== row) row.appendChild(host);
    host.replaceChildren();

    host.appendChild(element("span", { className: "uw-github-label" },
      state.user ? ("GitHub: " + (state.user.name || state.user.login)) : t("GitHub not connected")));

    if (!state.user) {
      host.appendChild(element("a", {
        className: "btn primary",
        href: API + "/auth/github"
      }, t("Connect GitHub")));
      return;
    }

    if (state.repositories.length) {
      const select = element("select", {
        className: "uw-github-repository",
        "aria-label": t("GitHub repository")
      });
      state.repositories.forEach(repo => {
        const option = element("option", { value: repo.full_name },
          repo.full_name + (repo.private ? " · " + t("Private") : " · " + t("Public")));
        select.appendChild(option);
      });
      select.value = state.selectedRepository || "";
      select.disabled = repositoryChangeInProgress || activeWrites > 0;
      select.addEventListener("change", async () => {
        if (repositoryChangeInProgress || activeWrites > 0) {
          select.value = state.selectedRepository || "";
          return;
        }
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
      host.appendChild(element("a", {
        className: "btn",
        href: API + "/auth/github/install"
      }, t("Install GitHub App")));
    }

    const refresh = element("button", { className: "btn", type: "button" }, t("Refresh"));
    refresh.disabled = repositoryChangeInProgress;
    refresh.addEventListener("click", initialize);
    host.appendChild(refresh);
  }

  async function initialize() {
    const requestId = ++initializationSequence;
    try {
      const me = await request("/api/me");
      if (requestId !== initializationSequence) return state;
      state.user = me.user || null;
      state.selectedRepository = me.selectedRepository || null;
      state.repositories = [];

      // Show or remove the account action immediately after authentication is known.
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

  window.UWGitHub = { state, initialize, listDocuments, readDocument, saveDocument };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize);
  else initialize();
})();
