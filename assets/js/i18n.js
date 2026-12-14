(() => {
  "use strict";

  const storageKey = "uw.locale";
  const supportedLocales = ["en", "ko"];
  const textSources = new WeakMap();
  const attributeSources = new WeakMap();
  const excludedSelector = ".brand,.uw-footer-brand > a,.language-link,.edit-source,.search-result-excerpt";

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
    const current = node.nodeValue;
    const state = textSources.get(node);
    if (!state || current !== state.rendered) {
      textSources.set(node, { source: current, rendered: null });
    }
    return textSources.get(node).source;
  }

  function originalAttribute(element, name) {
    let values = attributeSources.get(element);
    if (!values) {
      values = new Map();
      attributeSources.set(element, values);
    }
    const current = element.getAttribute(name);
    const state = values.get(name);
    if (!state || current !== state.rendered) {
      values.set(name, { source: current, rendered: null });
    }
    return values.get(name).source;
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

    let match = trimmed.match(/^(\d+) GitHub document\(s\) available · Select one to edit, or start a new document\.$/);
    if (match && dictionary["messages.githubDocumentsAvailable"]) {
      return interpolate(dictionary["messages.githubDocumentsAvailable"], { count: match[1] });
    }

    match = trimmed.match(/^(\d+) matching documents?$/);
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

    match = trimmed.match(/^Folder list loaded · (\d+) Markdown files in this folder$/);
    if (match && dictionary["messages.folderListLoaded"]) {
      return interpolate(dictionary["messages.folderListLoaded"], { count: match[1] });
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

    const separator = trimmed.lastIndexOf(" · ");
    if (separator >= 0) {
      const suffix = trimmed.slice(separator + 3);
      if (dictionary[suffix]) {
        return value.replace(trimmed, trimmed.slice(0, separator + 3) + dictionary[suffix]);
      }
    }

    match = trimmed.match(/^(\d+) unreadable document\(s\) skipped$/);
    if (match && dictionary["messages.unreadableSkipped"]) {
      return interpolate(dictionary["messages.unreadableSkipped"], { count: match[1] });
    }
    return value;
  }

  function translateNode(node) {
    if (isExcluded(node)) return;
    const source = originalText(node);
    const next = translate(source);
    const state = textSources.get(node);
    state.rendered = next;
    if (node.nodeValue !== next) node.nodeValue = next;
  }

  function translateElement(element) {
    if (isExcluded(element)) return;
    for (const name of ["title", "placeholder", "aria-label", "aria-roledescription"]) {
      if (!element.hasAttribute(name)) continue;
      const source = originalAttribute(element, name);
      const next = translate(source);
      const state = attributeSources.get(element).get(name);
      state.rendered = next;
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
    const introductionLink = document.querySelector('.introduction-link');
    if (introductionLink) introductionLink.href = locale === 'ko' ? '/ko/introduction/' : '/introduction/';
    updateLanguageControl();
  }

  function updateLanguageControl() {
    const link = document.querySelector(".language-link");
    if (!link) return;
    link.href = window.location.pathname + (locale === "ko" ? "?lang=en" : "?lang=ko");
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
      if (persist) {
        try { localStorage.setItem(storageKey, locale); } catch (_) {}
      }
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

  // Apply the stored locale synchronously before deferred page scripts run.
  // This prevents account controls from briefly rendering in the default language.
  locale = initialLocale;
  document.documentElement.lang = locale;

  observeDynamicContent();
  setLanguage(initialLocale, true);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      updateLanguageControl();
      if (!observer && !loading) observeDynamicContent();
    }, { once: true });
  }
})();