(() => {
  "use strict";

  const API = "https://universeworkspace-auth.jsootv.workers.dev";
  const state = { user: null, repositories: [], selectedRepository: null, repositoryError: null, documentRoot: "docs", documentFolderExists: false, hasMarkdownDocuments: false, ready: false };
  let initializationSequence = 0;
  let authenticationResolved = false;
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
        authenticationResolved = true;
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
      if (window.UWI18n && typeof window.UWI18n.t === "function") {
        const translated = window.UWI18n.t(key);
        if (translated !== key) return translated;
      }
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
    const accountSlot = signOut && signOut.closest(".uw-account-action-slot");
    const isDocumentPage = ["/create.html", "/edit.html", "/image-library.html", "/sidebar-manager.html"].includes(window.location.pathname);

    // Keep the static sign-out element in place; only update its visibility and state.
    if (signOut && actions && locale) {
      signOut.textContent = t("Sign out");
      if (authenticationResolved) signOut.hidden = !state.user;
      if (accountSlot) accountSlot.hidden = !authenticationResolved || !state.user;
      signOut.disabled = repositoryChangeInProgress || activeWrites > 0;
    }

    if (options.accountOnly) return;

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

    if (!authenticationResolved) {
      host.setAttribute("aria-live", "polite");
      host.appendChild(element("span", { className: "uw-github-label uw-github-checking" },
        t("Checking GitHub connection...")));
      return;
    }

    host.removeAttribute("aria-live");
    host.appendChild(element("span", { className: "uw-github-label" },
      state.user ? ("GitHub: " + (state.user.name || state.user.login)) : t("GitHub not connected")));

    if (!state.user) {
      const returnTo =
        window.location.pathname +
        window.location.search +
        window.location.hash;

      const loginUrl = new URL(API + "/auth/github");
      loginUrl.searchParams.set("return_to", returnTo);
      loginUrl.searchParams.set("select_account", "1");

      host.appendChild(element("a", {
        className: "btn primary",
        href: loginUrl.toString()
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
    } else if (state.repositoryError) {
      host.appendChild(element("span", { className: "uw-github-label" },
        "GitHub connected, but repositories could not be loaded: " + state.repositoryError));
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
    authenticationResolved = false;
    renderConnection();
    let me;
    try {
      me = await request("/api/me");
    } catch (error) {
      if (requestId !== initializationSequence) return state;
      if (error.status !== 401) console.error("GitHub authentication could not be loaded:", error);
      state.user = null;
      authenticationResolved = true;
      state.repositories = [];
      state.selectedRepository = null;
      state.repositoryError = null;
      state.ready = false;
      renderConnection();
      document.dispatchEvent(new CustomEvent("uw:github-state-changed", { detail: state }));
      return state;
    }

    if (requestId !== initializationSequence) return state;
    state.user = me.user || null;
    authenticationResolved = true;
    state.selectedRepository = me.selectedRepository || null;
    state.repositories = [];
    state.repositoryError = null;

    // Reveal the authenticated account immediately. Repository access is a
    // separate step and must not be reported as an authentication failure.
    renderConnection({ accountOnly: true });

    if (me.appInstalled) {
      try {
        const result = await request("/api/repositories");
        if (requestId !== initializationSequence) return state;
        state.repositories = result.repositories || [];

        const hasValidSelection = state.repositories.some(
          repo => repo.full_name === state.selectedRepository
        );
        if (!hasValidSelection) state.selectedRepository = null;

        if (state.repositories.length > 0 && !hasValidSelection) {
          // Use the first accessible repository as the initial selection.
          // Users can change it from the repository dropdown at any time.
          const firstRepository = state.repositories[0].full_name;
          const selection = await request("/api/select-repository", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ full_name: firstRepository })
          });
          if (requestId !== initializationSequence) return state;
          state.selectedRepository = selection.selectedRepository || firstRepository;
        }
      } catch (error) {
        if (requestId !== initializationSequence) return state;
        console.error("GitHub repositories could not be loaded:", error);
        state.repositoryError = error.message || "Unknown repository access error";
      }
    }

    state.ready = Boolean(state.user && state.selectedRepository);
    if (requestId !== initializationSequence) return state;
    renderConnection();
    document.dispatchEvent(new CustomEvent("uw:github-state-changed", { detail: state }));
    return state;
  }

  async function listDocuments() {
    if (!state.ready) throw new Error("Connect GitHub and select a repository first.");
    const result = await request("/api/documents");
    state.documentRoot = result.docsRoot || result.path || "docs";
    state.documentFolderExists = result.folderExists === true;
    state.hasMarkdownDocuments = result.hasMarkdownDocuments === true;
    return result;
  }

  async function createFolder(path) {
    if (!state.ready) throw new Error("Connect GitHub and select a repository first.");
    if (repositoryChangeInProgress) throw new Error("Wait for the repository change to finish.");
    activeWrites++; renderConnection();
    try { return await request("/api/folder", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path }) }); }
    finally { activeWrites = Math.max(0, activeWrites - 1); renderConnection(); }
  }

  async function deleteFolder(path) {
    if (!state.ready) throw new Error("Connect GitHub and select a repository first.");
    if (repositoryChangeInProgress) throw new Error("Wait for the repository change to finish.");
    activeWrites++; renderConnection();
    try { return await request("/api/folder", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path }) }); }
    finally { activeWrites = Math.max(0, activeWrites - 1); renderConnection(); }
  }

  async function deleteDocument(path) {
    if (!state.ready) throw new Error("Connect GitHub and select a repository first.");
    if (repositoryChangeInProgress) throw new Error("Wait for the repository change to finish.");
    activeWrites++; renderConnection();
    try { return await request("/api/document", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path }) }); }
    finally { activeWrites = Math.max(0, activeWrites - 1); renderConnection(); }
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

  async function readSiteConfig() {
    if (!state.ready) throw new Error("Connect GitHub and select a repository first.");
    return request("/api/site-config");
  }

  async function saveSiteConfig(content, sha) {
    if (!state.ready) throw new Error("Connect GitHub and select a repository first.");
    if (repositoryChangeInProgress) throw new Error("Wait for the repository change to finish.");
    activeWrites++;
    renderConnection();
    try {
      return await request("/api/site-config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, sha, message: "Update documentation navigation and publishing settings" })
      });
    } finally {
      activeWrites = Math.max(0, activeWrites - 1);
      renderConnection();
    }
  }

  async function listImages() {
    if (!state.ready) throw new Error("Connect GitHub and select a repository first.");
    const result = await request("/api/images");
    if (result.documentRoot) state.documentRoot = result.documentRoot;
    return result;
  }

  async function saveImageMetadata(record) {
    if (!state.ready) throw new Error("Connect GitHub and select a repository first.");
    if (repositoryChangeInProgress) throw new Error("Wait for the repository change to finish.");
    activeWrites++;
    renderConnection();
    try {
      return await request("/api/image-metadata", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(record)
      });
    } finally {
      activeWrites = Math.max(0, activeWrites - 1);
      renderConnection();
    }
  }

  async function uploadImage(file) {
    if (!state.ready) throw new Error("Connect GitHub and select a repository first.");
    if (repositoryChangeInProgress) throw new Error("Wait for the repository change to finish before uploading.");
    const form = new FormData();
    form.append("file", file, file.name);
    activeWrites++;
    renderConnection();
    try { return await request("/api/image", { method: "POST", body: form }); }
    finally { activeWrites = Math.max(0, activeWrites - 1); renderConnection(); }
  }
  document.addEventListener("uw:locale-changed", renderConnection);

  const signOutButton = document.getElementById("githubSignOut");
  if (signOutButton) signOutButton.addEventListener("click", handleSignOutClick);

  window.UWGitHub = { state, initialize, listDocuments, readSiteConfig, saveSiteConfig, listImages, saveImageMetadata, createFolder, deleteFolder, deleteDocument, readDocument, saveDocument, uploadImage,
    imageUrl(path) { return API + "/api/image?path=" + encodeURIComponent(path); }
  };
  renderConnection();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize);
  else initialize();
})();
