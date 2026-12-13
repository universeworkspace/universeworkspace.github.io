(() => {
  "use strict";

  const versionUrl = "/assets/data/version.json";

  function addVersionBadge(version) {
    const brand = document.querySelector(".brand");
    if (!brand || brand.querySelector(".product-version")) return;

    brand.style.display = "inline-flex";
    brand.style.alignItems = "center";
    brand.style.flexWrap = "nowrap";
    brand.style.whiteSpace = "nowrap";
    brand.style.width = "max-content";
    brand.style.flex = "0 0 auto";

    const badge = document.createElement("small");
    badge.className = "product-version";
    badge.textContent = `v${version.version}`;
    badge.title = [version.releaseName, version.releaseDate].filter(Boolean).join(" · ");
    badge.style.display = "inline-flex";
    badge.style.alignItems = "center";
    badge.style.flex = "0 0 auto";
    badge.style.margin = "0";
    badge.style.color = "#98a2b3";
    badge.style.fontSize = "11px";
    badge.style.fontWeight = "500";
    badge.style.whiteSpace = "nowrap";
    badge.style.lineHeight = "1.2";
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
