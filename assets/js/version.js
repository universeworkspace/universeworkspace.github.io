(() => {
  "use strict";

  const versionUrl = "/assets/data/version.json";

  function addVersionBadge(version) {
    const brand = document.querySelector(".brand");
    if (!brand || brand.querySelector(".product-version")) return;

    // Keep the brand as normal inline text so the space between its text and span is preserved.
    // The version is a separate inline badge with a deliberate left gap.
    const badge = document.createElement("small");
    badge.className = "product-version";
    badge.textContent = `v${version.version}`;
    badge.title = [version.releaseName, version.releaseDate].filter(Boolean).join(" · ");
    badge.style.display = "inline-block";
    badge.style.marginLeft = "8px";
    badge.style.verticalAlign = "middle";
    badge.style.color = "#98a2b3";
    badge.style.fontSize = "11px";
    badge.style.fontWeight = "500";
    badge.style.whiteSpace = "nowrap";
    badge.style.lineHeight = "1.2";
    brand.appendChild(badge);
  }

  function updateChangelogLinkLabel() {
    const link = document.querySelector(".release-history-link");
    if (!link) return;
    link.textContent = document.documentElement.lang === "ko" ? "업데이트 내역" : "Release History";
  }

  function addChangelogLink(url) {
    const nav = document.querySelector(".uw-primary-nav, .header-actions, .workspace-nav, .header-links");
    if (!nav) return;

    let link = nav.querySelector(".release-history-link");
    if (!link) {
      link = document.createElement("a");
      link.className = "release-history-link";
      link.style.cssText = "color:#667085;text-decoration:none;font-size:12px;white-space:nowrap";
      nav.appendChild(link);
    }

    link.href = url || "/changelog/";
    updateChangelogLinkLabel();
  }

  document.addEventListener("uw:locale-changed", updateChangelogLinkLabel);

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
