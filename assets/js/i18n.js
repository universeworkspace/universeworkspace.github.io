(() => {
  "use strict";

  const storageKey = "uw.locale";
  const supportedLocales = ["en", "ko"];
  const textSources = new WeakMap();
  const attributeSources = new WeakMap();
  const excludedSelector = ".language-link,.edit-source,.search-result-excerpt";

  let locale = "en";
  let dictionary = {};
  let observer = null;
  let loading = false;

  function isExcluded(node) {
    const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!element || element.closest(excludedSelector)) return true;
    const documentBody = element.closest(".doc");
    return Boolean(documentBody && !element.closest(".md-edit-trigger,.workspace-ui"));
  }

  function originalText(node) {
    if (!textSources.has(node)) textSources.set(node, node.nodeValue);
    return textSources.get(node);
  }

  function originalAttribute(element, name) {
    let values = attributeSources.get(element);
    if (!values) {
      values = new Map();
      attributeSources.set(element, values);
    }
    if (!values.has(name)) values.set(name, element.getAttribute(name));
    return values.get(name);
  }

  function interpolate(template, values) {
    return template.replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? ""));
  }

  function translate(source) {
    const value = String(source ?? "");
    const trimmed = value.trim();
    if (!trimmed) return value;

    const exact = dictionary[trimmed];
    if (typeof exact === "string") return value.replace(trimmed, exact);

    let match = trimmed.match(/^(\d+) matching documents?$/);
    if (match) {
      const key = match[1] === "1" ? "messages.searchOneResult" : "messages.searchManyResults";
      const template = dictionary[key];
      if (template) return interpolate(template, { count: match[1] });
    }

    match = trimmed.match(/^(\d+) document\(s\) matched your search\.$/);
    if (match) {
      const template = dictionary["messages.searchStatus"];
      if (template) return interpolate(template, { count: match[1] });
    }

    match = trimmed.match(/^Loaded (\d+) document\(s\) from (.+)$/);
    if (match) {
      const template = dictionary["messages.loadedDocuments"];
      if (template) return interpolate(template, { count: match[1], path: match[2] });
    }

    match = trimmed.match(/^No Markdown documents found in (.+)$/);
    if (match) {
      const template = dictionary["messages.noMarkdownAtPath"];
      if (template) return interpolate(template, { path: match[1] });
    }

    const prefixes = Object.keys(dictionary)
      .filter(key => key.endsWith(" · ") || key.endsWith(": "))
      .sort((a, b) => b.length - a.length);
    for (const prefix of prefixes) {
      if (trimmed.startsWith(prefix)) {
        return value.replace(trimmed, dictionary[prefix] + trimmed.slice(prefix.length));
      }
    }

    const suffixes = [
      [" · Editable", " · Editable"],
      [" · Read-only (Save downloads a copy)", " · Read-only (Save downloads a copy)"],
      [" · Refresh complete", " · Refresh complete"]
    ];
    for (const [suffix] of suffixes) {
      if (trimmed.endsWith(suffix)) {
        const start = trimmed.slice(0, -suffix.length);
        const translatedStart = dictionary[start] || start;
        const translatedSuffix = dictionary[suffix.trim()] || suffix;
        return value.replace(trimmed, translatedStart + translatedSuffix);
      }
    }
    return value;
  }

  function translateNode(node) {
    if (isExcluded(node)) return;
    const source = originalText(node);
    const next = translate(source);
    if (node.nodeValue !== next) node.nodeValue = next;
  }

  function translateElement(element) {
    if (isExcluded(element)) return;
    for (const name of ["title", "placeholder", "aria-label", "aria-roledescription"]) {
      if (!element.hasAttribute(name)) continue;
      const source = originalAttribute(element, name);
      const next = translate(source);
      if (element.getAttribute(name) !== next) element.setAttribute(name, next);
    }
  }

  function applyTranslations(root = document.body) {
    if (!root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) translateNode(node);

    const elements = [];
    if (root.nodeType === Node.ELEMENT_NODE) elements.push(root);
    if (root.querySelectorAll) elements.push(...root.querySelectorAll("*"));
    for (const element of elements) translateElement(element);

    document.documentElement.lang = locale;
    if (document.title) {
      if (!window.__uwOriginalTitle) window.__uwOriginalTitle = document.title;
      document.title = translate(window.__uwOriginalTitle);
    }
    updateLanguageControl();
  }

  function updateLanguageControl() {
    const link = document.querySelector(".language-link");
    if (!link) return;
    link.href = "#language";
    link.textContent = locale === "ko" ? "English" : "Korean";
    link.setAttribute("aria-label", locale === "ko" ? "Switch to English" : "Switch to Korean");
  }

  async function setLanguage(nextLocale, persist = true) {
    if (!supportedLocales.includes(nextLocale) || loading) return;
    loading = true;
    try {
      const response = await fetch("/assets/i18n/" + nextLocale + ".json", { cache: "no-cache" });
      if (!response.ok) throw new Error("Language resource could not be loaded: " + nextLocale);
      const resource = await response.json();
      locale = nextLocale;
      dictionary = resource.translations || {};
      if (persist) localStorage.setItem(storageKey, locale);
      applyTranslations();
      document.dispatchEvent(new CustomEvent("uw:locale-changed", { detail: { locale } }));
    } catch (error) {
      console.error("Workspace language could not be changed.", error);
    } finally {
      loading = false;
    }
  }

  function observeDynamicContent() {
    if (observer) observer.disconnect();
    observer = new MutationObserver(records => {
      for (const record of records) {
        if (record.type === "characterData") {
          translateNode(record.target);
        } else if (record.type === "attributes") {
          translateElement(record.target);
        } else {
          for (const node of record.addedNodes) {
            if (node.nodeType === Node.TEXT_NODE) translateNode(node);
            else if (node.nodeType === Node.ELEMENT_NODE) applyTranslations(node);
          }
        }
      }
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["title", "placeholder", "aria-label", "aria-roledescription"]
    });
  }

  window.UWI18n = {
    get locale() { return locale; },
    t: translate,
    setLanguage,
    apply: applyTranslations
  };

  document.addEventListener("click", event => {
    const control = event.target.closest(".language-link");
    if (!control) return;
    event.preventDefault();
    setLanguage(locale === "en" ? "ko" : "en");
  });

  const legacyUrl = new URL(window.location.href);
  const legacyLocale = legacyUrl.searchParams.get("lang");
  if (legacyUrl.searchParams.has("lang")) {
    legacyUrl.searchParams.delete("lang");
    history.replaceState(history.state, "", legacyUrl.pathname + legacyUrl.search + legacyUrl.hash);
  }

  let initialLocale = "en";
  try {
    const saved = localStorage.getItem(storageKey);
    if (supportedLocales.includes(saved)) initialLocale = saved;
    else if (legacyLocale === "ko") initialLocale = "ko";
  } catch (_) {
    if (legacyLocale === "ko") initialLocale = "ko";
  }

  setLanguage(initialLocale, true).then(observeDynamicContent);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      updateLanguageControl();
      if (!observer && !loading) observeDynamicContent();
    }, { once: true });
  }
})();