    /**
     * UniverseWorkspace GitHub authentication and repository-access Worker
     * Cloudflare Workers runtime (ES modules)
     *
     * Required bindings:
     *   Environment variables / secrets:
     *     GITHUB_APP_ID
     *     GITHUB_CLIENT_ID
     *     GITHUB_CLIENT_SECRET       (Secret)
     *     GITHUB_PRIVATE_KEY         (Secret; contents of the downloaded .pem file)
     *     SESSION_SECRET             (Secret; long random string)
     *   KV namespace binding:
     *     SESSIONS                   (bind the UNIVERSEWORKSPACE_SESSIONS namespace)
     *
     * GitHub App configuration:
     *   OAuth callback URL:
     *     https://universeworkspace-auth.jsootv.workers.dev/auth/github/callback
     *   Setup URL:
     *     https://universeworkspace-auth.jsootv.workers.dev/auth/github/setup
     *   App slug used below:
     *     universeworkspace
     */

    const APP_SLUG = "universeworkspace";
    const FRONTEND_ORIGIN = "https://universeworkspace.net";
    const WORKER_ORIGIN = "https://universeworkspace-auth.jsootv.workers.dev";
    const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
    const REMEMBER_TTL_SECONDS = 60 * 60 * 24 * 180;
    const OAUTH_REFRESH_BUFFER_SECONDS = 5 * 60;
    const STATE_TTL_SECONDS = 60 * 10;

    export default {
      async fetch(request, env) {
        try {
          return await handleRequest(request, env);
        } catch (error) {
          console.error("UniverseWorkspace Worker error:", error);
          return json({ error: "Internal server error" }, 500, request);
        }
      }
    };

    async function handleRequest(request, env) {
      const url = new URL(request.url);
      const path = url.pathname;

      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: corsHeaders(request) });
      }

      if (path === "/" && request.method === "GET") {
        return html(homePage(), 200, request);
      }
      if (path === "/health" && request.method === "GET") {
        return json({ status: "ok", service: "UniverseWorkspace GitHub authentication" }, 200, request);
      }
      if (path === "/auth/github" && request.method === "GET") {
        return startGitHubLogin(request, env);
      }
      if (path === "/auth/github/callback" && request.method === "GET") {
        return finishGitHubLogin(request, env);
      }
      if (path === "/auth/github/install" && request.method === "GET") {
        return installOrReconnectGitHubApp(request, env);
      }
      if (path === "/auth/github/setup" && request.method === "GET") {
        return finishAppInstallation(request, env);
      }
      if (path === "/auth/logout" && request.method === "POST") {
        return logout(request, env);
      }
      if (path === "/api/me" && request.method === "GET") {
        return getCurrentUser(request, env);
      }
      if (path === "/api/repositories" && request.method === "GET") {
        return listRepositories(request, env);
      }
      if (path === "/api/select-repository" && request.method === "POST") {
        return selectRepository(request, env);
      }

      if (path === "/api/site-config" && request.method === "GET") return readSiteConfig(request, env);
      if (path === "/api/site-config" && request.method === "POST") return writeSiteConfig(request, env);

      if (path === "/api/documents" && request.method === "GET") {
        return listDocuments(request, env);
      }
      if (path === "/api/folder" && request.method === "POST") {
        return createDocumentFolder(request, env);
      }
      if (path === "/api/folder" && request.method === "DELETE") {
        return deleteDocumentFolder(request, env);
      }
      if (path === "/api/document" && request.method === "GET") {
        return readDocument(request, env);
      }
      if (path === "/api/document" && request.method === "POST") {
        return writeDocument(request, env);
      }
      if (path === "/api/document" && request.method === "DELETE") {
        return deleteDocument(request, env);
      }
      if (path === "/api/images" && request.method === "GET") {
        return listImages(request, env);
      }
      if (path === "/api/image-metadata" && request.method === "POST") {
        return saveImageMetadata(request, env);
      }
      if (path === "/api/image" && request.method === "POST") {
        return uploadImage(request, env);
      }
      if (path === "/api/image" && request.method === "GET") {
        return readImage(request, env);
      }


      return json({ error: "Not found" }, 404, request);
    }

    async function startGitHubLogin(request, env) {
      requireEnv(env, ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "SESSION_SECRET", "SESSIONS"]);

      const requestUrl = new URL(request.url);

      // Reuse a previously approved GitHub authorization when available.
      const rememberedSession = await restoreRememberedSession(request, env);
      if (rememberedSession) {
        const response = new Response(
          installPage(rememberedSession.githubUser),
          {
            status: 200,
            headers: {
              "Content-Type": "text/html; charset=utf-8",
              "Cache-Control": "no-store",
              ...corsHeaders(request)
            }
          }
        );
        response.headers.append("Set-Cookie", await makeSessionCookie(rememberedSession.sid, env));
        return response;
      }

      // Accept only a relative path to prevent external redirects.
      const requestedReturnTo = requestUrl.searchParams.get("return_to") || "/";

      let returnTo = "/";

      try {
        const target = new URL(requestedReturnTo, FRONTEND_ORIGIN);

        if (target.origin === FRONTEND_ORIGIN) {
          returnTo = target.pathname + target.search + target.hash;
        }
      } catch {
        returnTo = "/";
      }

      const state = randomToken(32);

      await env.SESSIONS.put(
        `oauth-state:${state}`,
        JSON.stringify({
          status: "pending",
          returnTo
        }),
        { expirationTtl: STATE_TTL_SECONDS }
      );

      const callback = `${WORKER_ORIGIN}/auth/github/callback`;
      const authorize = new URL("https://github.com/login/oauth/authorize");

      authorize.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
      authorize.searchParams.set("redirect_uri", callback);
      authorize.searchParams.set("scope", "read:user user:email");
      authorize.searchParams.set("state", state);

      return Response.redirect(authorize.toString(), 302);
    }

    async function finishGitHubLogin(request, env) {
      requireEnv(env, ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "SESSION_SECRET", "SESSIONS"]);
      const url = new URL(request.url);
      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");
      const denied = url.searchParams.get("error");
      if (denied) return html(messagePage("GitHub authorization was not completed.", "Please return to UniverseWorkspace and try again."), 400, request);
      if (!code || !state) return html(messagePage("The GitHub callback is incomplete.", "Please start the GitHub connection again."), 400, request);

      const stateValue = await env.SESSIONS.get(`oauth-state:${state}`);

      let stateData;

      try {
        stateData = stateValue ? JSON.parse(stateValue) : null;
      } catch {
        stateData = null;
      }

      if (!stateData || stateData.status !== "pending") {
        return html(
          messagePage(
            "The login request expired or could not be verified.",
            "Please start the GitHub connection again."
          ),
          400,
          request
        );
      }

      await env.SESSIONS.delete(`oauth-state:${state}`);

      const returnTo = stateData.returnTo || "/";

      const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { "Accept": "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: env.GITHUB_CLIENT_ID,
          client_secret: env.GITHUB_CLIENT_SECRET,
          code,
          redirect_uri: `${WORKER_ORIGIN}/auth/github/callback`
        })
      });
      const tokenData = await tokenResponse.json();
      if (!tokenResponse.ok || !tokenData.access_token) {
        console.error("GitHub OAuth token exchange failed:", tokenData.error || tokenResponse.status);
        return html(messagePage("GitHub sign-in failed.", "Check the GitHub App OAuth settings and try again."), 502, request);
      }

      const userResponse = await fetch("https://api.github.com/user", {
        headers: githubHeaders(tokenData.access_token)
      });
      if (!userResponse.ok) return html(messagePage("Could not retrieve your GitHub account.", "Please try signing in again."), 502, request);
      const user = await userResponse.json();

      const sid = randomToken(32);
      const session = {
        githubUser: {
          id: user.id,
          login: user.login,
          name: user.name || user.login,
          avatar_url: user.avatar_url
        },
        oauthAccessToken: tokenData.access_token,
        oauthRefreshToken: tokenData.refresh_token || null,
        oauthExpiresAt: tokenData.expires_in
          ? Math.floor(Date.now() / 1000) + Number(tokenData.expires_in)
          : null,
        oauthRefreshExpiresAt: tokenData.refresh_token_expires_in
          ? Math.floor(Date.now() / 1000) + Number(tokenData.refresh_token_expires_in)
          : null,
        rememberId: randomToken(32),
        installationId: null,
        selectedRepository: null,
        returnTo,
        createdAt: new Date().toISOString()
      };
      await env.SESSIONS.put(`session:${sid}`, JSON.stringify(session), { expirationTtl: SESSION_TTL_SECONDS });
      await saveRememberedCredential(env, session);

      const response = new Response(installPage(session.githubUser), {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          ...corsHeaders(request)
        }
      });
      response.headers.append("Set-Cookie", await makeSessionCookie(sid, env));
      response.headers.append("Set-Cookie", makeRememberCookie(session.rememberId));
      return response;
    }

    async function installOrReconnectGitHubApp(request, env) {
  requireEnv(env, ["GITHUB_APP_ID", "GITHUB_PRIVATE_KEY", "SESSION_SECRET", "SESSIONS"]);

  const session = await getSession(request, env);
  if (!session) {
    return Response.redirect(`${WORKER_ORIGIN}/auth/github`, 302);
  }

  // Reuse an installation that this signed-in GitHub account already has.
  const existingInstallationId = await findUserAppInstallation(
    session.oauthAccessToken,
    env.GITHUB_APP_ID
  );

  if (existingInstallationId) {
    const isNewInstallation =
      session.installationId !== String(existingInstallationId);

    session.installationId = String(existingInstallationId);

    if (isNewInstallation) {
      session.selectedRepository = null;
    }

    await saveSession(request, env, session);

    return html(
      connectedPage(
        session.githubUser,
        "already-installed",
        session.returnTo || "/"
      ),
      200,
      request
    );
  }

  // No installation exists for this account; proceed with first-time setup.
  return Response.redirect(
    `https://github.com/apps/${APP_SLUG}/installations/new`,
    302
  );
}

/**
 * Finds an installation of this GitHub App accessible to the signed-in user.
 * Returns its ID, or null when no matching installation exists.
 */
async function findUserAppInstallation(accessToken, appId) {
  const perPage = 100;

  for (let page = 1; ; page++) {
    const response = await fetch(
      `https://api.github.com/user/installations?per_page=${perPage}&page=${page}`,
      { headers: githubHeaders(accessToken) }
    );

    if (!response.ok) {
      console.error(
        "Could not list GitHub user installations:",
        response.status
      );
      throw new Error("Could not verify existing GitHub App installations.");
    }

    const data = await response.json();
    const installations = Array.isArray(data.installations)
      ? data.installations
      : [];

    const matchingInstallation = installations.find(
      item => Number(item.app_id) === Number(appId)
    );

    if (matchingInstallation) {
      return String(matchingInstallation.id);
    }

    if (installations.length < perPage) {
      return null;
    }
  }
}

async function finishAppInstallation(request, env) {
      requireEnv(env, ["GITHUB_APP_ID", "GITHUB_PRIVATE_KEY", "SESSION_SECRET", "SESSIONS"]);
      const session = await getSession(request, env);
      if (!session) return redirect("/auth/github");
      const url = new URL(request.url);
      const installationId = url.searchParams.get("installation_id");
      const setupAction = url.searchParams.get("setup_action");

      if (!installationId || !/^\d+$/.test(installationId)) {
        return html(
          messagePage(
            "No valid GitHub App installation was received.",
            "Please install the UniverseWorkspace GitHub App and try again."
          ),
          400,
          request
        );
      }

      // Verify that the installation belongs to the GitHub account that signed in.
      const appJwt = await createAppJwt(env);
      const installationResponse = await fetch(`https://api.github.com/app/installations/${encodeURIComponent(installationId)}`, {
        headers: githubHeaders(appJwt, "Bearer")
      });
      if (!installationResponse.ok) {
        console.error("Could not verify installation:", installationResponse.status);
        return html(messagePage("Could not verify the GitHub App installation.", "Confirm that the App was installed and try again."), 502, request);
      }
      const installation = await installationResponse.json();
      // Confirm that the signed-in GitHub user can access this installation.
      const belongsToUser = await userCanAccessInstallation(
        session.oauthAccessToken,
        installationId
      );

      if (belongsToUser === null) {
        return html(
          messagePage(
            "Could not verify your GitHub App installation.",
            "Please sign in again and retry the installation."
          ),
          502,
          request
        );
      }
      if (!belongsToUser || Number(installation.app_id) !== Number(env.GITHUB_APP_ID)) {
        return html(messagePage("This installation is not available to the signed-in GitHub account.", "Check the GitHub account used for sign-in and App installation."), 403, request);
      }

      const isNewInstallation =
        session.installationId !== String(installationId);

      session.installationId = String(installationId);

      if (isNewInstallation) {
        session.selectedRepository = null;
      }

      await saveSession(request, env, session);

      return html(
        connectedPage(
          session.githubUser,
          setupAction || "installed",
          session.returnTo || "/"
        ),
        200,
        request
      );
    }

    /**
     * Checks every page of installations accessible to the signed-in GitHub user.
     * Returns:
     *   true  - the installation belongs to the signed-in user
     *   false - the installation is not accessible to that user
     *   null  - GitHub could not complete the verification request
     */
    async function userCanAccessInstallation(accessToken, installationId) {
      const perPage = 100;

      for (let page = 1; ; page++) {
        const response = await fetch(
          `https://api.github.com/user/installations?per_page=${perPage}&page=${page}`,
          { headers: githubHeaders(accessToken) }
        );

        if (!response.ok) {
          console.error(
            "Could not list GitHub user installations:",
            response.status
          );
          return null;
        }

        const data = await response.json();
        const installations = Array.isArray(data.installations)
          ? data.installations
          : [];

        if (
          installations.some(
            item => String(item.id) === String(installationId)
          )
        ) {
          return true;
        }

        if (installations.length < perPage) {
          return false;
        }
      }
    }

    async function getCurrentUser(request, env) {
      const session = await getSession(request, env);
      if (!session) return json({ authenticated: false }, 401, request);
      return json({
        authenticated: true,
        user: session.githubUser,
        appInstalled: Boolean(session.installationId),
        selectedRepository: session.selectedRepository
      }, 200, request);
    }

    async function listRepositories(request, env) {
      const session = await getSession(request, env);
      if (!session) return json({ error: "Sign-in required" }, 401, request);
      if (!session.installationId) return json({ error: "Install the UniverseWorkspace GitHub App first" }, 409, request);

      const installationToken = await createInstallationToken(env, session.installationId);
      const result = await getAllInstallationRepositories(installationToken);

      if (!result.ok) {
        return json({
          error: "Could not list installed repositories",
          details: result.data.message
        }, result.status, request);
      }

      return json({
        repositories: result.repositories.map(repo => ({
          full_name: repo.full_name,
          name: repo.name,
          private: repo.private,
          default_branch: repo.default_branch,
          html_url: repo.html_url
        }))
      }, 200, request);
    }

    /**
     * Retrieves every repository included in the GitHub App installation.
     * GitHub returns at most 100 repositories per page.
     */
    async function getAllInstallationRepositories(installationToken) {
      const perPage = 100;
      const repositories = [];

      for (let page = 1; ; page++) {
        const response = await fetch(
          `https://api.github.com/installation/repositories?per_page=${perPage}&page=${page}`,
          { headers: githubHeaders(installationToken) }
        );

        const data = await response.json();

        if (!response.ok) {
          return { ok: false, status: response.status, data };
        }

        const pageRepositories = Array.isArray(data.repositories)
          ? data.repositories
          : [];

        repositories.push(...pageRepositories);

        if (pageRepositories.length < perPage) break;
      }

      return { ok: true, repositories };
    }

    async function selectRepository(request, env) {
      if (request.headers.get("Origin") !== FRONTEND_ORIGIN) {
        return json({ error: "Request origin is not allowed" }, 403, request);
      }

      const session = await getSession(request, env);
      if (!session) return json({ error: "Sign-in required" }, 401, request);
      if (!session.installationId) return json({ error: "Install the GitHub App first" }, 409, request);
      let body;
      try { body = await request.json(); } catch { return json({ error: "A JSON request body is required" }, 400, request); }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return json({ error: "The request body must be a JSON object" }, 400, request);
      }
      const fullName = String(body.full_name || "").trim();
      if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fullName)) return json({ error: "Invalid repository name" }, 400, request);

      const installationToken = await createInstallationToken(env, session.installationId);
      const result = await getAllInstallationRepositories(installationToken);

      if (!result.ok) {
        return json({ error: "Could not verify repository access" }, result.status, request);
      }

      const allowed = result.repositories.some(
        repo => repo.full_name.toLowerCase() === fullName.toLowerCase()
      );
      if (!allowed) return json({ error: "This repository is not included in the GitHub App installation" }, 403, request);

      session.selectedRepository = fullName;
      await saveSession(request, env, session);
      return json({ selectedRepository: fullName }, 200, request);
    }

    /* =========================================================
       GitHub document management API
       Resolve and consistently use each repository's document root.
       ========================================================= */

    function normalizeDocumentRoot(value) {
      let root = String(value || "").trim().replace(/^['"]|['"]$/g, "");
      root = root.replace(/^\.\//, "").replace(/\/+$/, "");
      if (!root || root.startsWith("/") || root.includes("\\") ||
          root.split("/").some(part => !part || part === "." || part === "..")) {
        throw new Error("The repository document root must be a safe relative path.");
      }
      return root;
    }

    async function resolveDocumentRoot(repository, token) {
      const configResponse = await fetch(githubContentsUrl(repository, "mkdocs.yml"), {
        headers: githubHeaders(token)
      });
      if (configResponse.ok) {
        const config = await configResponse.json();
        if (config.type === "file" && config.content) {
          const yaml = decodeUtf8Base64(config.content);
          const match = yaml.match(/^\s*docs_dir\s*:\s*(.*?)\s*(?:#.*)?$/m);
          if (match && match[1]) {
            const root = normalizeDocumentRoot(match[1]);
            const check = await fetch(githubContentsUrl(repository, root), { headers: githubHeaders(token) });
            if (check.ok) return { root, exists: true };
            if (check.status === 404) return { root, exists: false };
            const detail = await check.json().catch(() => ({}));
            throw new Error(detail.message || "Could not verify the configured docs_dir.");
          }
        }
      } else if (configResponse.status !== 404) {
        const detail = await configResponse.json().catch(() => ({}));
        throw new Error(detail.message || "Could not read mkdocs.yml.");
      }

      for (const candidate of ["docs", "documents"]) {
        const check = await fetch(githubContentsUrl(repository, candidate), { headers: githubHeaders(token) });
        if (check.ok) return { root: candidate, exists: true };
        if (check.status !== 404) {
          const detail = await check.json().catch(() => ({}));
          throw new Error(detail.message || "Could not inspect repository document folders.");
        }
      }
      return { root: "docs", exists: false };
    }

    function getDocumentPath(rawPath, docsRoot, allowDirectory = false) {
      let path = String(rawPath || docsRoot).trim();
      if (allowDirectory) path = path.replace(/\/+$/, "");
      if (path !== docsRoot && !path.startsWith(docsRoot + "/")) {
        throw new Error(`Documents must be stored inside ${docsRoot}/.`);
      }
      if (path.includes("\\") || path.includes("\0") ||
          path.split("/").some(part => part === "." || part === ".." || part.trim() === "")) {
        throw new Error("Invalid document path.");
      }
      if (!allowDirectory && path !== docsRoot && !/\.(md|markdown)$/i.test(path)) {
        throw new Error("Only Markdown files are supported.");
      }
      return path;
    }

    function getSelectedRepository(session) {
      const fullName = session.selectedRepository;
      if (!fullName || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fullName)) {
        throw new Error("Select a repository before managing documents.");
      }
      return fullName;
    }

    function githubContentsUrl(repository, path) {
      const encodedPath = path.split("/").map(segment => encodeURIComponent(segment)).join("/");
      return `https://api.github.com/repos/${repository}/contents/${encodedPath}`;
    }

    async function getRepositoryAccess(request, env) {
      const session = await getSession(request, env);
      if (!session) return { response: json({ error: "Sign-in required" }, 401, request) };
      if (!session.installationId) return { response: json({ error: "GitHub App installation required" }, 409, request) };
      let repository;
      try { repository = getSelectedRepository(session); }
      catch (error) { return { response: json({ error: error.message }, 409, request) }; }
      const token = await createInstallationToken(env, session.installationId);
      return { session, repository, token };
    }

    function encodeUtf8Base64(value) {
      const bytes = new TextEncoder().encode(value);
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(binary);
    }

    function decodeBase64Bytes(value) {
      const binary = atob(String(value || "").replace(/\s/g, ""));
      return Uint8Array.from(binary, char => char.charCodeAt(0));
    }

    function decodeUtf8Base64(value) {
      return new TextDecoder().decode(decodeBase64Bytes(value));
    }

    async function readSiteConfig(request, env) {
      const access = await getRepositoryAccess(request, env);
      if (access.response) return access.response;
      const response = await fetch(githubContentsUrl(access.repository, "mkdocs.yml"), {
        headers: githubHeaders(access.token)
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 404) return json({ error: "The selected repository does not contain mkdocs.yml." }, 404, request);
      if (!response.ok || data.type !== "file" || typeof data.content !== "string") {
        return json({ error: "Could not read mkdocs.yml.", details: data.message }, response.status || 502, request);
      }
      return json({
        repository: access.repository,
        path: "mkdocs.yml",
        sha: data.sha,
        content: decodeUtf8Base64(data.content)
      }, 200, request);
    }

    async function writeSiteConfig(request, env) {
      if (request.headers.get("Origin") !== FRONTEND_ORIGIN) return json({ error: "Request origin is not allowed" }, 403, request);
      const access = await getRepositoryAccess(request, env);
      if (access.response) return access.response;
      let body;
      try { body = await request.json(); }
      catch { return json({ error: "A JSON request body is required" }, 400, request); }
      if (!body || typeof body !== "object" || Array.isArray(body) ||
          typeof body.content !== "string" || typeof body.sha !== "string" || !body.sha) {
        return json({ error: "The request must contain the current file SHA and complete YAML content." }, 400, request);
      }
      if (new TextEncoder().encode(body.content).length > 256 * 1024) {
        return json({ error: "mkdocs.yml exceeds the 256 KB limit." }, 413, request);
      }
      if (!/^docs_dir\\s*:/m.test(body.content) || !/^nav\\s*:/m.test(body.content)) {
        return json({ error: "The configuration must retain its top-level docs_dir and nav settings." }, 400, request);
      }
      const url = githubContentsUrl(access.repository, "mkdocs.yml");
      const currentResponse = await fetch(url, { headers: githubHeaders(access.token) });
      const current = await currentResponse.json().catch(() => ({}));
      if (currentResponse.status === 404) return json({ error: "mkdocs.yml no longer exists." }, 404, request);
      if (!currentResponse.ok || current.type !== "file" || !current.sha) {
        return json({ error: "Could not verify the current mkdocs.yml before saving.", details: current.message }, currentResponse.status || 502, request);
      }
      if (current.sha !== body.sha) {
        return json({ error: "mkdocs.yml changed in GitHub after this page was loaded. Refresh Sidebar Manager and review the latest structure before saving." }, 409, request);
      }
      const response = await fetch(url, {
        method: "PUT",
        headers: { ...githubHeaders(access.token), "Content-Type": "application/json" },
        body: JSON.stringify({
          message: String(body.message || "Update documentation navigation and publishing settings").slice(0, 200),
          sha: current.sha,
          content: encodeUtf8Base64(body.content)
        })
      });
      const saved = await response.json().catch(() => ({}));
      if (!response.ok) return json({ error: "GitHub could not save mkdocs.yml.", details: saved.message }, response.status, request);
      return json({
        saved: true,
        path: "mkdocs.yml",
        sha: saved.content?.sha || null,
        commit: saved.commit?.sha || null
      }, 200, request);
    }

    async function listDocuments(request, env) {
      const access = await getRepositoryAccess(request, env);
      if (access.response) return access.response;
      const rootInfo = await resolveDocumentRoot(access.repository, access.token);
      const url = new URL(request.url);
      let path;
      try { path = getDocumentPath(url.searchParams.get("path"), rootInfo.root, true); }
      catch (error) { return json({ error: error.message }, 400, request); }
      if (!rootInfo.exists) {
        return json({ path, docsRoot: rootInfo.root, folderExists: false, hasMarkdownDocuments: false, entries: [] }, 200, request);
      }
      const entries = [];
      const folderMap = new Map();
      const pending = [path];
      const maxEntries = 1000;
      while (pending.length && entries.length + folderMap.size < maxEntries) {
        const current = pending.shift();
        const response = await fetch(githubContentsUrl(access.repository, current), { headers: githubHeaders(access.token) });
        if (response.status === 404 && current === path) return json({ path, docsRoot: rootInfo.root, folderExists: false, hasMarkdownDocuments: false, entries: [], folders: [] }, 200, request);
        const data = await response.json();
        if (!response.ok) return json({ error: "Could not list documents", details: data.message }, response.status, request);
        if (!Array.isArray(data)) return json({ error: "The requested path is not a directory" }, 400, request);
        for (const item of data) {
          if (item.type === "dir") {
            folderMap.set(item.path, { name: item.name, path: item.path, type: "dir", documentCount: 0 });
            pending.push(item.path);
          } else if (item.type === "file" && /\.(md|markdown|txt)$/i.test(item.name) && item.name.toLowerCase() !== ".gitkeep") {
            entries.push({ name: item.name, path: item.path, type: "file", size: item.size, sha: item.sha });
            const parent = item.path.slice(0, item.path.lastIndexOf("/"));
            for (const [folderPath, folder] of folderMap) if (parent === folderPath || parent.startsWith(folderPath + "/")) folder.documentCount++;
          }
          if (entries.length + folderMap.size >= maxEntries) break;
        }
      }
      entries.sort((a, b) => a.path.localeCompare(b.path));
      const folders = [...folderMap.values()].sort((a, b) => a.path.localeCompare(b.path));
      return json({ path, docsRoot: rootInfo.root, folderExists: true, hasMarkdownDocuments: entries.length > 0, entries, folders }, 200, request);
    }

    async function createDocumentFolder(request, env) {
      if (request.headers.get("Origin") !== FRONTEND_ORIGIN) return json({ error: "Request origin is not allowed" }, 403, request);
      const access = await getRepositoryAccess(request, env);
      if (access.response) return access.response;
      let body;
      try { body = await request.json(); } catch { return json({ error: "A JSON request body is required" }, 400, request); }
      const rootInfo = await resolveDocumentRoot(access.repository, access.token);
      let folderPath;
      try { folderPath = getDocumentPath(body.path, rootInfo.root, true); } catch (error) { return json({ error: error.message }, 400, request); }
      if (folderPath === rootInfo.root) return json({ error: "Choose a folder name inside the document root." }, 400, request);
      const markerPath = folderPath + "/.gitkeep", markerUrl = githubContentsUrl(access.repository, markerPath);
      const check = await fetch(markerUrl, { headers: githubHeaders(access.token) });
      if (check.ok) return json({ error: "A folder with this name already exists." }, 409, request);
      if (check.status !== 404) { const detail = await check.json().catch(() => ({})); return json({ error: "Could not check the folder.", details: detail.message }, check.status, request); }
      const response = await fetch(markerUrl, { method: "PUT", headers: { ...githubHeaders(access.token), "Content-Type": "application/json" }, body: JSON.stringify({ message: "Create document folder " + folderPath, content: encodeUtf8Base64("Managed by UniverseWorkspace to preserve this folder in Git.") }) });
      const saved = await response.json();
      if (!response.ok) return json({ error: "GitHub could not create the folder.", details: saved.message }, response.status, request);
      return json({ created: true, path: folderPath }, 200, request);
    }

    async function deleteDocumentFolder(request, env) {
      if (request.headers.get("Origin") !== FRONTEND_ORIGIN) return json({ error: "Request origin is not allowed" }, 403, request);
      const access = await getRepositoryAccess(request, env);
      if (access.response) return access.response;
      let body;
      try { body = await request.json(); } catch { return json({ error: "A JSON request body is required" }, 400, request); }
      const rootInfo = await resolveDocumentRoot(access.repository, access.token);
      let folderPath;
      try { folderPath = getDocumentPath(body.path, rootInfo.root, true); } catch (error) { return json({ error: error.message }, 400, request); }
      if (folderPath === rootInfo.root) return json({ error: "The document root cannot be deleted." }, 400, request);
      if (folderPath === rootInfo.root + "/stylesheets" || folderPath === rootInfo.root + "/content") {
        return json({ error: "This folder is reserved and cannot be deleted." }, 403, request);
      }
      const folderResponse = await fetch(githubContentsUrl(access.repository, folderPath), { headers: githubHeaders(access.token) });
      const items = await folderResponse.json().catch(() => ({}));
      if (folderResponse.status === 404) return json({ error: "The folder does not exist." }, 404, request);
      if (!folderResponse.ok || !Array.isArray(items)) return json({ error: "Could not inspect the folder before deletion.", details: items.message }, folderResponse.status || 502, request);
      if (items.length !== 1 || items[0].type !== "file" || items[0].name !== ".gitkeep") {
        return json({ error: "Only physically empty folders can be deleted. This folder contains files or subfolders." }, 409, request);
      }
      const marker = items[0];
      const response = await fetch(githubContentsUrl(access.repository, marker.path), {
        method: "DELETE",
        headers: { ...githubHeaders(access.token), "Content-Type": "application/json" },
        body: JSON.stringify({ message: "Delete empty document folder " + folderPath, sha: marker.sha })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) return json({ error: "GitHub could not delete the folder marker.", details: result.message }, response.status, request);
      return json({ deleted: true, path: folderPath }, 200, request);
    }

    async function readDocument(request, env) {
      const access = await getRepositoryAccess(request, env);
      if (access.response) return access.response;

      const url = new URL(request.url);
      const rootInfo = await resolveDocumentRoot(access.repository, access.token);
      let path;

      try {
        path = getDocumentPath(url.searchParams.get("path"), rootInfo.root);
      } catch (error) {
        return json({ error: error.message }, 400, request);
      }

      if (path === rootInfo.root) {
        return json({ error: "A Markdown file path is required" }, 400, request);
      }

      const response = await fetch(
        githubContentsUrl(access.repository, path),
        { headers: githubHeaders(access.token) }
      );

      const data = await response.json();

      if (!response.ok) {
        return json({
          error: "Could not read document",
          details: data.message
        }, response.status, request);
      }

      if (data.type !== "file") {
        return json({ error: "The requested item is not a readable file" }, 400, request);
      }

      // Empty Markdown files are valid files. GitHub may also omit the
      // base64 content field for files served with a non-base64 encoding.
      let content = "";
      if (typeof data.content === "string" && data.content.length > 0) {
        content = decodeUtf8Base64(data.content);
      } else if (data.download_url) {
        const rawResponse = await fetch(data.download_url, {
          headers: githubHeaders(access.token)
        });
        if (!rawResponse.ok) {
          return json({
            error: "Could not download document content",
            details: "GitHub returned an empty Contents API payload and the raw download failed."
          }, rawResponse.status, request);
        }
        content = await rawResponse.text();
      }

      return json({
        path: data.path,
        name: data.name,
        sha: data.sha,
        content
      }, 200, request);
    }

    async function deleteDocument(request, env) {
      if (request.headers.get("Origin") !== FRONTEND_ORIGIN) return json({ error: "Request origin is not allowed" }, 403, request);
      const access = await getRepositoryAccess(request, env);
      if (access.response) return access.response;
      let body;
      try { body = await request.json(); } catch { return json({ error: "A JSON request body is required" }, 400, request); }
      const rootInfo = await resolveDocumentRoot(access.repository, access.token);
      let path;
      try { path = getDocumentPath(body.path, rootInfo.root); } catch (error) { return json({ error: error.message }, 400, request); }
      if (path === rootInfo.root || !/\.(md|markdown|txt)$/i.test(path.split("/").pop())) {
        return json({ error: "A Markdown document path is required." }, 400, request);
      }
      const current = await fetch(githubContentsUrl(access.repository, path), { headers: githubHeaders(access.token) });
      const file = await current.json().catch(() => ({}));
      if (current.status === 404) return json({ error: "The document does not exist." }, 404, request);
      if (!current.ok || file.type !== "file" || !file.sha) {
        return json({ error: "Could not verify the document before deletion.", details: file.message }, current.status || 502, request);
      }
      const response = await fetch(githubContentsUrl(access.repository, path), {
        method: "DELETE",
        headers: { ...githubHeaders(access.token), "Content-Type": "application/json" },
        body: JSON.stringify({ message: "Delete document " + path, sha: file.sha })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) return json({ error: "GitHub could not delete the document.", details: result.message }, response.status, request);
      return json({ deleted: true, path }, 200, request);
    }

    async function writeDocument(request, env) {
      // Reject requests that do not originate from the Workspace website.
      if (request.headers.get("Origin") !== FRONTEND_ORIGIN) {
        return json({ error: "Request origin is not allowed" }, 403, request);
      }

      const access = await getRepositoryAccess(request, env);
      if (access.response) return access.response;

      let body;

      try {
        body = await request.json();
      } catch {
        return json({ error: "A JSON request body is required" }, 400, request);
      }

      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return json({ error: "The request body must be a JSON object" }, 400, request);
      }

      const rootInfo = await resolveDocumentRoot(access.repository, access.token);
      let path;

      try {
        path = getDocumentPath(body.path, rootInfo.root);
      } catch (error) {
        return json({ error: error.message }, 400, request);
      }

      if (path === rootInfo.root) {
        return json({ error: "A Markdown file path is required" }, 400, request);
      }

      if (typeof body.content !== "string") {
        return json({ error: "Document content must be a string" }, 400, request);
      }

      if (new TextEncoder().encode(body.content).length > 1024 * 1024) {
        return json({ error: "Documents are limited to 1 MB in this version" }, 413, request);
      }

      const url = githubContentsUrl(access.repository, path);

      // Retrieve the current SHA when updating an existing document.
      const existingResponse = await fetch(url, {
        headers: githubHeaders(access.token)
      });

      let sha = null;

      if (existingResponse.ok) {
        const existing = await existingResponse.json();

        if (existing.type !== "file") {
          return json({ error: "The target path is not a file" }, 400, request);
        }

        sha = existing.sha;
      } else if (existingResponse.status !== 404) {
        const errorData = await existingResponse.json();

        return json({
          error: "Could not check the existing document",
          details: errorData.message
        }, existingResponse.status, request);
      }

      const commitMessage = String(body.message || (
        sha ? `Update ${path}` : `Create ${path}`
      )).trim().slice(0, 200);

      const payload = {
        message: commitMessage || `Save ${path}`,
        content: encodeUtf8Base64(body.content)
      };

      if (sha) payload.sha = sha;

      const saveResponse = await fetch(url, {
        method: "PUT",
        headers: {
          ...githubHeaders(access.token),
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      });

      const saved = await saveResponse.json();

      if (!saveResponse.ok) {
        return json({
          error: "GitHub could not save the document",
          details: saved.message
        }, saveResponse.status, request);
      }

      return json({
        saved: true,
        path: saved.content.path,
        sha: saved.content.sha,
        commit: {
          sha: saved.commit.sha,
          message: saved.commit.message
        }
      }, 200, request);
    }

    async function listImages(request, env) {
      const access = await getRepositoryAccess(request, env);
      if (access.response) return access.response;

      const rootInfo = await resolveDocumentRoot(access.repository, access.token);
      const assetsPath = rootInfo.root + "/assets";
      const pending = [assetsPath];
      const images = [];
      const maxImages = 1500;
      const allowedTypes = {
        png: "image/png",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        gif: "image/gif",
        webp: "image/webp"
      };

      while (pending.length && images.length < maxImages) {
        const current = pending.shift();
        const response = await fetch(githubContentsUrl(access.repository, current), {
          headers: githubHeaders(access.token)
        });

        if (response.status === 404 && current === assetsPath) break;
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          return json({ error: "Could not list repository images", details: data.message }, response.status, request);
        }
        if (!Array.isArray(data)) {
          return json({ error: "The image assets path is not a directory" }, 400, request);
        }

        for (const item of data) {
          if (item.type === "dir") {
            pending.push(item.path);
            continue;
          }
          if (item.type !== "file") continue;
          const extension = String(item.name || "").split(".").pop().toLowerCase();
          const contentType = allowedTypes[extension];
          if (!contentType || item.name === ".image-library.json") continue;

          images.push({
            name: item.name,
            path: item.path,
            size: item.size,
            sha: item.sha,
            contentType
          });
          if (images.length >= maxImages) break;
        }
      }

      images.sort((a, b) => a.path.localeCompare(b.path));

      const catalogPath = assetsPath + "/.image-library.json";
      const catalogResponse = await fetch(githubContentsUrl(access.repository, catalogPath), {
        headers: githubHeaders(access.token)
      });
      let metadata = {};
      if (catalogResponse.ok) {
        const catalogFile = await catalogResponse.json();
        if (catalogFile.type === "file" && catalogFile.content) {
          try {
            const catalog = JSON.parse(decodeUtf8Base64(catalogFile.content));
            if (catalog && catalog.images && typeof catalog.images === "object" && !Array.isArray(catalog.images)) {
              metadata = catalog.images;
            }
          } catch {
            return json({ error: "The image metadata catalog is invalid JSON." }, 500, request);
          }
        } else if (catalogFile.type !== "file") {
          return json({ error: "The image metadata catalog could not be read." }, 500, request);
        }
      } else if (catalogResponse.status !== 404) {
        const detail = await catalogResponse.json().catch(() => ({}));
        return json({ error: "Could not read image metadata", details: detail.message }, catalogResponse.status, request);
      }

      return json({
        repository: access.repository,
        documentRoot: rootInfo.root,
        assetsPath,
        images,
        metadata,
        truncated: images.length >= maxImages
      }, 200, request);
    }

    async function saveImageMetadata(request, env) {
      if (request.headers.get("Origin") !== FRONTEND_ORIGIN) {
        return json({ error: "Request origin is not allowed" }, 403, request);
      }

      const access = await getRepositoryAccess(request, env);
      if (access.response) return access.response;

      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: "A JSON request body is required" }, 400, request);
      }

      const rootInfo = await resolveDocumentRoot(access.repository, access.token);
      const assetsPath = rootInfo.root + "/assets";
      const imagePath = String(body.path || "").trim();
      const allowedExtensions = /\.(png|jpe?g|gif|webp)$/i;
      if (!imagePath.startsWith(assetsPath + "/") ||
          imagePath.includes("\\") ||
          imagePath.includes("\0") ||
          imagePath.split("/").some(part => part === "." || part === ".." || part.trim() === "") ||
          !allowedExtensions.test(imagePath)) {
        return json({ error: "Invalid image path." }, 400, request);
      }

      const imageResponse = await fetch(githubContentsUrl(access.repository, imagePath), {
        headers: githubHeaders(access.token)
      });
      const imageFile = await imageResponse.json().catch(() => ({}));
      if (imageResponse.status === 404) return json({ error: "The image does not exist in the selected repository." }, 404, request);
      if (!imageResponse.ok || imageFile.type !== "file") {
        return json({ error: "Could not verify the image file.", details: imageFile.message }, imageResponse.status || 502, request);
      }

      const asText = (value, limit) => typeof value === "string" ? value.trim().slice(0, limit) : "";
      const tags = Array.isArray(body.tags)
        ? [...new Set(body.tags.map(tag => asText(tag, 40)).filter(Boolean))].slice(0, 20)
        : [];

      const record = {
        title: asText(body.title, 140),
        alt: asText(body.alt, 240),
        description: asText(body.description, 1200),
        tags,
        category: asText(body.category, 60),
        source: asText(body.source, 600),
        license: asText(body.license, 300),
        updatedAt: new Date().toISOString()
      };

      const catalogPath = assetsPath + "/.image-library.json";
      const catalogUrl = githubContentsUrl(access.repository, catalogPath);
      const existingResponse = await fetch(catalogUrl, { headers: githubHeaders(access.token) });
      let catalog = { version: 1, images: {} };
      let sha = null;

      if (existingResponse.ok) {
        const existingFile = await existingResponse.json();
        sha = existingFile.sha || null;
        if (existingFile.content) {
          try {
            const existingCatalog = JSON.parse(decodeUtf8Base64(existingFile.content));
            if (existingCatalog && existingCatalog.images && typeof existingCatalog.images === "object" && !Array.isArray(existingCatalog.images)) {
              catalog = { version: 1, images: existingCatalog.images };
            }
          } catch {
            return json({ error: "The existing image metadata catalog is invalid JSON." }, 409, request);
          }
        }
      } else if (existingResponse.status !== 404) {
        const detail = await existingResponse.json().catch(() => ({}));
        return json({ error: "Could not load the existing image metadata catalog.", details: detail.message }, existingResponse.status, request);
      }

      catalog.images[imagePath] = record;
      const encoded = encodeUtf8Base64(JSON.stringify(catalog, null, 2) + "\n");
      if (encoded.length > 180000) return json({ error: "The image metadata catalog has reached its size limit." }, 413, request);

      const payload = {
        message: "Update image metadata for " + imageFile.name,
        content: encoded
      };
      if (sha) payload.sha = sha;

      const saveResponse = await fetch(catalogUrl, {
        method: "PUT",
        headers: { ...githubHeaders(access.token), "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const saved = await saveResponse.json().catch(() => ({}));
      if (!saveResponse.ok) {
        return json({ error: "GitHub could not save the image metadata.", details: saved.message }, saveResponse.status, request);
      }

      return json({ saved: true, path: imagePath, metadata: record }, 200, request);
    }

    async function uploadImage(request, env) {
      // Images are uploaded only from the Workspace website.
      if (request.headers.get("Origin") !== FRONTEND_ORIGIN) {
        return json({ error: "Request origin is not allowed" }, 403, request);
      }

      const access = await getRepositoryAccess(request, env);
      if (access.response) return access.response;

      let form;
      try {
        form = await request.formData();
      } catch {
        return json({ error: "A multipart image upload is required" }, 400, request);
      }

      const file = form.get("file");
      if (!file || typeof file.arrayBuffer !== "function") {
        return json({ error: "Choose an image file to upload" }, 400, request);
      }

      const allowedTypes = {
        "image/png": "png",
        "image/jpeg": "jpg",
        "image/gif": "gif",
        "image/webp": "webp"
      };
      const extension = allowedTypes[file.type];
      if (!extension) {
        return json({ error: "Only PNG, JPEG, GIF, and WebP images are supported" }, 415, request);
      }

      const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
      if (file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
        return json({ error: "Images must be smaller than 5 MB" }, 413, request);
      }

      const originalName = String(file.name || "image")
        .replace(/\.[^.]*$/, "")
        .normalize("NFKD")
        .replace(/[^A-Za-z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48) || "image";
      const rootInfo = await resolveDocumentRoot(access.repository, access.token);
      const fileName = `${Date.now()}_${originalName}_${randomToken(5)}.${extension}`;
      const path = `${rootInfo.root}/assets/${fileName}`;
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      const content = btoa(binary);
      const url = githubContentsUrl(access.repository, path);
      const response = await fetch(url, {
        method: "PUT",
        headers: {
          ...githubHeaders(access.token),
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          message: `Upload image ${fileName}`,
          content
        })
      });
      const result = await response.json();
      if (!response.ok) {
        return json({
          error: "GitHub could not upload the image",
          details: result.message
        }, response.status, request);
      }

      return json({
        uploaded: true,
        path: result.content.path,
        markdownPath: `assets/${fileName}`,
        documentRoot: rootInfo.root,
        name: fileName,
        size: file.size,
        contentType: file.type
      }, 201, request);
    }

    async function readImage(request, env) {
      const access = await getRepositoryAccess(request, env);
      if (access.response) return access.response;
      const rootInfo = await resolveDocumentRoot(access.repository, access.token);
      let path;
      try {
        const requested = String(new URL(request.url).searchParams.get("path") || "");
        path = requested.startsWith(rootInfo.root + "/assets/") ? requested : "";
        if (!path || path.includes("\\") || path.includes("\0") || path.split("/").some(part => part === ".." || part === ".")) {
          throw new Error("Invalid image path.");
        }
      } catch (error) {
        return json({ error: error.message }, 400, request);
      }
      const response = await fetch(githubContentsUrl(access.repository, path), { headers: githubHeaders(access.token) });
      const data = await response.json();
      if (!response.ok) return json({ error: "Could not read image", details: data.message }, response.status, request);
      if (data.type !== "file") return json({ error: "The requested image is not a readable file" }, 404, request);
      const extension = path.split(".").pop().toLowerCase();
      const contentType = ({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" })[extension];
      if (!contentType) return json({ error: "Unsupported image type" }, 415, request);
      let imageBytes;
      if (data.content) imageBytes = decodeBase64Bytes(data.content);
      else if (data.download_url) {
        const rawResponse = await fetch(data.download_url, { headers: githubHeaders(access.token) });
        if (!rawResponse.ok) return json({ error: "Could not download image bytes from GitHub" }, rawResponse.status, request);
        imageBytes = new Uint8Array(await rawResponse.arrayBuffer());
      } else return json({ error: "GitHub did not provide image content" }, 502, request);
      return new Response(imageBytes, {
        status: 200,
        headers: { "Content-Type": contentType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", ...corsHeaders(request) }
      });
    }

    async function logout(request, env) {
      // A browser logout request must originate from the Workspace website.
      if (request.headers.get("Origin") !== FRONTEND_ORIGIN) {
        return json({ error: "Request origin is not allowed" }, 403, request);
      }

      const sid = await getSessionId(request, env);
      const rememberId = getCookieValue(request, "uw_remember");
      if (sid) {
        const raw = await env.SESSIONS.get(`session:${sid}`);
        if (raw) { try { const session = JSON.parse(raw); if (session.rememberId) await env.SESSIONS.delete(`remember:${session.rememberId}`); } catch {} }
        await env.SESSIONS.delete(`session:${sid}`);
      }
      if (rememberId) await env.SESSIONS.delete(`remember:${rememberId}`);
      const response = new Response(JSON.stringify({ signedOut: true, rememberedAuthorizationCleared: true }), {
        status: 200, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...corsHeaders(request) }
      });
      response.headers.append("Set-Cookie", "uw_session=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0");
      response.headers.append("Set-Cookie", "uw_remember=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0");
      return response;
    }

    async function createInstallationToken(env, installationId) {
      const jwt = await createAppJwt(env);
      const response = await fetch(`https://api.github.com/app/installations/${encodeURIComponent(installationId)}/access_tokens`, {
        method: "POST",
        headers: { ...githubHeaders(jwt, "Bearer"), "Content-Type": "application/json" },
        body: JSON.stringify({})
      });
      const data = await response.json();
      if (!response.ok || !data.token) {
        console.error("Installation token request failed:", data.message || response.status);
        throw new Error("Could not create a GitHub installation access token");
      }
      return data.token;
    }

    async function createAppJwt(env) {
      requireEnv(env, ["GITHUB_APP_ID", "GITHUB_PRIVATE_KEY"]);
      const now = Math.floor(Date.now() / 1000);
      const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
      const payload = base64Url(JSON.stringify({
        iat: now - 60,
        exp: now + 8 * 60,
        iss: String(env.GITHUB_APP_ID)
      }));
      const unsigned = `${header}.${payload}`;
      const keyData = pemToPkcs8(env.GITHUB_PRIVATE_KEY);
      const key = await crypto.subtle.importKey(
        "pkcs8", keyData,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["sign"]
      );
      const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
      return `${unsigned}.${base64UrlBytes(new Uint8Array(signature))}`;
    }

    function pemToPkcs8(pem) {
      const clean = pem.replace(/-----BEGIN [^-]+-----/g, "").replace(/-----END [^-]+-----/g, "").replace(/\s+/g, "");
      const raw = Uint8Array.from(atob(clean), c => c.charCodeAt(0));
      if (pem.includes("BEGIN PRIVATE KEY")) return raw;
      if (!pem.includes("BEGIN RSA PRIVATE KEY")) throw new Error("The GitHub private key must be an RSA .pem private key");
      // Wrap PKCS#1 RSA key bytes in the PKCS#8 PrivateKeyInfo structure.
      const algorithm = new Uint8Array([0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00]);
      const octet = derElement(0x04, raw);
      const version = new Uint8Array([0x02, 0x01, 0x00]);
      const body = concatBytes(version, algorithm, octet);
      return derElement(0x30, body);
    }

    function derElement(tag, bytes) {
      const length = encodeDerLength(bytes.length);
      return concatBytes(new Uint8Array([tag]), length, bytes);
    }
    function encodeDerLength(length) {
      if (length < 128) return new Uint8Array([length]);
      const values = [];
      let n = length;
      while (n > 0) { values.unshift(n & 255); n >>= 8; }
      return new Uint8Array([0x80 | values.length, ...values]);
    }
    function concatBytes(...arrays) {
      const total = arrays.reduce((sum, a) => sum + a.length, 0);
      const result = new Uint8Array(total);
      let offset = 0;
      for (const array of arrays) { result.set(array, offset); offset += array.length; }
      return result;
    }

    async function getSession(request, env) {
      const sid = await getSessionId(request, env);
      if (!sid) return null;

      const raw = await env.SESSIONS.get(`session:${sid}`);
      if (!raw) return null;

      let session;
      try {
        session = JSON.parse(raw);
      } catch {
        return null;
      }

      if (
        session.oauthExpiresAt &&
        session.oauthExpiresAt <= Math.floor(Date.now() / 1000) + OAUTH_REFRESH_BUFFER_SECONDS
      ) {
        const refreshed = await refreshOAuthCredential(env, {
          accessToken: session.oauthAccessToken,
          refreshToken: session.oauthRefreshToken,
          expiresAt: session.oauthExpiresAt,
          refreshExpiresAt: session.oauthRefreshExpiresAt
        });

        if (!refreshed) {
          await env.SESSIONS.delete(`session:${sid}`);
          if (session.rememberId) {
            await env.SESSIONS.delete(`remember:${session.rememberId}`);
          }
          return null;
        }

        session.oauthAccessToken = refreshed.accessToken;
        session.oauthRefreshToken = refreshed.refreshToken;
        session.oauthExpiresAt = refreshed.expiresAt;
        session.oauthRefreshExpiresAt = refreshed.refreshExpiresAt;

        await env.SESSIONS.put(
          `session:${sid}`,
          JSON.stringify(session),
          { expirationTtl: SESSION_TTL_SECONDS }
        );
        await saveRememberedCredential(env, session);
      }

      return session;
    }

    async function restoreRememberedSession(request, env) {
      const rememberId = getCookieValue(request, "uw_remember");
      if (!rememberId || !/^[A-Za-z0-9_-]{40,}$/.test(rememberId)) return null;

      const raw = await env.SESSIONS.get(`remember:${rememberId}`);
      if (!raw) return null;

      let credential;
      try {
        credential = JSON.parse(raw);
      } catch {
        await env.SESSIONS.delete(`remember:${rememberId}`);
        return null;
      }

      const refreshed = await refreshOAuthCredential(env, credential);
      if (!refreshed) {
        await env.SESSIONS.delete(`remember:${rememberId}`);
        return null;
      }

      const userResponse = await fetch("https://api.github.com/user", {
        headers: githubHeaders(refreshed.accessToken)
      });

      if (!userResponse.ok) {
        if (userResponse.status === 401 || userResponse.status === 403) {
          await env.SESSIONS.delete(`remember:${rememberId}`);
          return null;
        }
        throw new Error("Could not verify the remembered GitHub authorization.");
      }

      const user = await userResponse.json();
      const sid = randomToken(32);
      const session = {
        githubUser: {
          id: user.id,
          login: user.login,
          name: user.name || user.login,
          avatar_url: user.avatar_url
        },
        oauthAccessToken: refreshed.accessToken,
        oauthRefreshToken: refreshed.refreshToken,
        oauthExpiresAt: refreshed.expiresAt,
        oauthRefreshExpiresAt: refreshed.refreshExpiresAt,
        rememberId,
        installationId: null,
        selectedRepository: null,
        returnTo: new URL(request.url).searchParams.get("return_to") || "/",
        createdAt: new Date().toISOString()
      };

      await env.SESSIONS.put(
        `session:${sid}`,
        JSON.stringify(session),
        { expirationTtl: SESSION_TTL_SECONDS }
      );
      await saveRememberedCredential(env, session);

      return { sid, ...session };
    }

    async function refreshOAuthCredential(env, credential) {
      const now = Math.floor(Date.now() / 1000);
      const accessToken = credential.accessToken || credential.oauthAccessToken;
      const refreshToken = credential.refreshToken || credential.oauthRefreshToken || null;
      const expiresAt = credential.expiresAt || credential.oauthExpiresAt || null;
      const refreshExpiresAt = credential.refreshExpiresAt || credential.oauthRefreshExpiresAt || null;

      if (!accessToken) return null;

      // Classic non-expiring OAuth tokens have no expires_at or refresh token.
      if (!expiresAt || expiresAt > now + OAUTH_REFRESH_BUFFER_SECONDS) {
        return { accessToken, refreshToken, expiresAt, refreshExpiresAt };
      }

      if (!refreshToken || (refreshExpiresAt && refreshExpiresAt <= now)) {
        return null;
      }

      const response = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: {
          "Accept": "application/json",
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          client_id: env.GITHUB_CLIENT_ID,
          client_secret: env.GITHUB_CLIENT_SECRET,
          grant_type: "refresh_token",
          refresh_token: refreshToken
        })
      });

      let data;
      try {
        data = await response.json();
      } catch {
        return null;
      }

      if (!response.ok || !data.access_token) {
        console.error("GitHub OAuth token refresh failed:", data.error || response.status);
        return null;
      }

      return {
        accessToken: data.access_token,
        refreshToken: data.refresh_token || refreshToken,
        expiresAt: data.expires_in
          ? now + Number(data.expires_in)
          : null,
        refreshExpiresAt: data.refresh_token_expires_in
          ? now + Number(data.refresh_token_expires_in)
          : refreshExpiresAt
      };
    }

    async function saveRememberedCredential(env, session) {
      if (!session.rememberId || !session.oauthAccessToken) return;

      await env.SESSIONS.put(
        `remember:${session.rememberId}`,
        JSON.stringify({
          accessToken: session.oauthAccessToken,
          refreshToken: session.oauthRefreshToken || null,
          expiresAt: session.oauthExpiresAt || null,
          refreshExpiresAt: session.oauthRefreshExpiresAt || null
        }),
        { expirationTtl: REMEMBER_TTL_SECONDS }
      );
    }

    function getCookieValue(request, name) {
      const cookieHeader = request.headers.get("Cookie") || "";
      const escapedName = name.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\$&");
      const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${escapedName}=([^;]+)`));
      return match ? decodeURIComponent(match[1]) : null;
    }

    function makeRememberCookie(rememberId) {
      return `uw_remember=${encodeURIComponent(rememberId)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${REMEMBER_TTL_SECONDS}`;
    }
    async function getSessionId(request, env) {
      const cookie = request.headers.get("Cookie") || "";
      const match = cookie.match(/(?:^|;\s*)uw_session=([^;]+)/);
      if (!match) return null;
      const [sid, signature] = decodeURIComponent(match[1]).split(".");
      if (!sid || !signature) return null;
      const expected = await signSessionId(sid, env);
      return timingSafeEqual(signature, expected) ? sid : null;
    }
    async function makeSessionCookie(sid, env) {
      const signature = await signSessionId(sid, env);
      return `uw_session=${encodeURIComponent(`${sid}.${signature}`)}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=${SESSION_TTL_SECONDS}`;
    }
    async function signSessionId(sid, env) {
      const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(sid));
      return base64UrlBytes(new Uint8Array(signature));
    }
    function timingSafeEqual(a, b) {
      if (a.length !== b.length) return false;
      let diff = 0;
      for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
      return diff === 0;
    }
    async function saveSession(request, env, session) {
      const sid = await getSessionId(request, env);
      if (!sid) throw new Error("Session cookie is missing or invalid");
      await env.SESSIONS.put(`session:${sid}`, JSON.stringify(session), { expirationTtl: SESSION_TTL_SECONDS });
    }

    function githubHeaders(token, scheme = "Bearer") {
      return {
        "Authorization": `${scheme} ${token}`,
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "UniverseWorkspace"
      };
    }
    function requireEnv(env, names) {
      const missing = names.filter(name => !env[name]);
      if (missing.length) throw new Error(`Missing Worker configuration: ${missing.join(", ")}`);
    }
    function randomToken(byteLength) {
      const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
      return base64UrlBytes(bytes);
    }
    function base64Url(value) { return base64UrlBytes(new TextEncoder().encode(value)); }
    function base64UrlBytes(bytes) {
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    }
    function json(data, status = 200, request = null) {
      return new Response(JSON.stringify(data, null, 2), {
        status,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...(request ? corsHeaders(request) : {}) }
      });
    }
    function html(content, status = 200, request = null) {
      return new Response(content, {
        status,
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", ...(request ? corsHeaders(request) : {}) }
      });
    }
    function redirect(path) { return Response.redirect(`${WORKER_ORIGIN}${path}`, 302); }
    function corsHeaders(request) {
      const origin = request.headers.get("Origin");
      const headers = { "Vary": "Origin" };
      if (origin === FRONTEND_ORIGIN) {
        headers["Access-Control-Allow-Origin"] = FRONTEND_ORIGIN;
        headers["Access-Control-Allow-Credentials"] = "true";
        headers["Access-Control-Allow-Methods"] = "GET, POST, DELETE, OPTIONS";
        headers["Access-Control-Allow-Headers"] = "Content-Type";
      }
      return headers;
    }
    function homePage() {
      return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>UniverseWorkspace Auth</title><style>body{font:16px system-ui;max-width:720px;margin:70px auto;padding:0 22px;color:#222}a{display:inline-block;padding:12px 18px;background:#24292f;color:white;text-decoration:none;border-radius:6px}p{line-height:1.6;color:#555}</style></head><body><h1>UniverseWorkspace GitHub Connection</h1><p>This service handles secure GitHub sign-in and repository authorization for UniverseWorkspace.</p><p><a href="/auth/github">Connect GitHub</a></p><p><a href="/health">Check service status</a></p></body></html>`;
    }
    function installPage(user) {
      return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect GitHub App</title><style>body{font:16px system-ui;max-width:680px;margin:70px auto;padding:0 22px;color:#222}a{display:inline-block;padding:12px 18px;background:#24292f;color:white;text-decoration:none;border-radius:6px}p{line-height:1.6;color:#555}</style></head><body><h1>GitHub account verified</h1><p>Signed in as <strong>${escapeHtml(user.login)}</strong>.</p><p>Next, install the UniverseWorkspace GitHub App and select the repository that UniverseWorkspace may manage.</p><p><a href="/auth/github/install">Install / authorize repository access</a></p></body></html>`;
    }

    function connectedPage(user, action, returnTo = "/") {
      let safeReturnTo = "/";

      try {
        const target = new URL(returnTo, FRONTEND_ORIGIN);

        if (target.origin === FRONTEND_ORIGIN) {
          safeReturnTo = target.pathname + target.search + target.hash;
        }
      } catch {
        safeReturnTo = "/";
      }

      const destination = FRONTEND_ORIGIN + safeReturnTo;

      const safeDestination = JSON.stringify(destination)
          .replace(/</g, "\\u003c")
          .replace(/>/g, "\\u003e")
          .replace(/&/g, "\\u0026")
          .replace(/\u2028/g, "\\u2028")
          .replace(/\u2029/g, "\\u2029");

      return `<!doctype html>
    <html lang="en">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <title>GitHub connected</title>
      <style>
        body {
          font: 16px system-ui;
          max-width: 680px;
          margin: 70px auto;
          padding: 0 22px;
          color: #222;
        }
        p { line-height: 1.6; color: #555; }
      </style>
    </head>
    <body>
      <h1>GitHub App connected</h1>
      <p>
        Signed in as
        <strong>${escapeHtml(user.login)}</strong>.
      </p>
      <p>
        Repository access has been verified.
      </p>
      <p id="redirectStatus">
        Returning to UniverseWorkspace...
      </p>
      <p>
        <a href="${escapeHtml(destination)}">
          Continue to UniverseWorkspace
        </a>
      </p>

      <script>
        const destination = ${safeDestination};

        window.setTimeout(() => {
          window.location.replace(destination);
        }, 1200);
      </script>
    </body>
    </html>`;
    }

    function messagePage(title, message) {
      return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GitHub connection</title><style>body{font:16px system-ui;max-width:680px;margin:70px auto;padding:0 22px;color:#222}p{line-height:1.6;color:#555}a{color:#0969da}</style></head><body><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p><p><a href="/auth/github">Try again</a></p></body></html>`;
    }
    function escapeHtml(value) {
      return String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
    }