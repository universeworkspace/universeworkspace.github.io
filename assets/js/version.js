(() => {
  "use strict";

  const versionUrl = "/assets/data/version.json";

  function addVersionBadge(version) {
    const brand = document.querySelector(".brand");
    if (!brand || brand.querySelector(".product-version")) return;

    brand.style.cssText += ";display:inline-flex;align-items:center;gap:8px;white-space:nowrap;flex:0 0 auto";

    const badge = document.createElement("small");
    badge.className = "product-version";
    badge.textContent = `v${version.version}`;
    badge.title = [version.releaseName, version.releaseDate].filter(Boolean).join(" · ");
    badge.style.cssText = "display:inline-flex;align-items:center;margin:0;color:#98a2b3;font-size:11px;font-weight:500;white-space:nowrap;line-height:1.2";
    brand.appendChild(badge);
  }

  function addChangelogLink(url) {
    const nav = document.querySelector(".header-actions, .workspace-nav, .header-links");
    if (!nav || nav.querySelector(".release-history-link")) return;

    const link = document.createElement("a");
    link.className = "release-history-link";
    link.href = url || "/changelog/";
    link.textContent = document.documentElement.lang === "ko" ? "변경 이력" : "Release history";
    link.style.cssText = "color:#667085;text-decoration:none;font-size:12px;white-space:nowrap";
    nav.appendChild(link);
  }

  fetch(versionUrl, { cache: "no-cache" })
    .then(response => {
      if (!response.ok) throw new Error(`Version metadata request failed: HTTP ${response.status}`);
      return response.json();
    })
    .then(version => {
      if (!version || typeof version.version !== "string" || !version.version.trim()) {
        throw new Error("Version metadata is missing a valid version value.");
      }

      addVersionBadge(version);
      addChangelogLink(version.changelogUrl);
    })
    .catch(error => {
      console.error("Markdown Workspace version information could not be loaded.", error);
    });
})();
