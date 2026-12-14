(() => {
  "use strict";
  const controls = document.querySelectorAll("[data-collapse-target][data-collapse-key]");
  controls.forEach(button => {
    const targetSelector = button.dataset.collapseTarget;
    const key = button.dataset.collapseKey;
    const target = document.querySelector(targetSelector);
    if (!target) return;

    const labels = {
      en: { expanded: button.dataset.labelExpanded || "Hide tools", collapsed: button.dataset.labelCollapsed || "Show tools" },
      ko: { expanded: button.dataset.labelExpandedKo || "도구 접기", collapsed: button.dataset.labelCollapsedKo || "도구 펼치기" }
    };
    const apply = collapsed => {
      document.body.classList.toggle(key, collapsed);
      button.setAttribute("aria-expanded", String(!collapsed));
      button.textContent = (labels[document.documentElement.lang === "ko" ? "ko" : "en"][collapsed ? "collapsed" : "expanded"]);
    };
    let collapsed = false;
    try { collapsed = localStorage.getItem("uw:" + key) === "1"; } catch {}
    apply(collapsed);
    button.addEventListener("click", () => {
      collapsed = !document.body.classList.contains(key);
      apply(collapsed);
      try { localStorage.setItem("uw:" + key, collapsed ? "1" : "0"); } catch {}
    });
    document.addEventListener("uw:locale-changed", () => apply(document.body.classList.contains(key)));
  });
})();