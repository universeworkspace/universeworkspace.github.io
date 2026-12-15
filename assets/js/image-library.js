(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const t = key => window.UWI18n && typeof window.UWI18n.t === "function" ? window.UWI18n.t(key) : key;
  const state = { images: [], metadata: {}, documentRoot: "docs", assetsPath: "", repository: "", ready: false, busy: false, activeImage: null };

  function setText(id, value) {
    const node = $(id);
    if (node) node.textContent = value;
  }

  function imageMetadata(path) {
    const metadata = state.metadata[path];
    return metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata : {};
  }

  function currentGitHubState() {
    return window.UWGitHub && window.UWGitHub.state ? window.UWGitHub.state : null;
  }

  function updateTarget() {
    const github = currentGitHubState();
    const target = $("repositoryTarget");
    const ready = Boolean(github && github.ready && github.selectedRepository);
    state.ready = ready;
    if (!target) return;
    target.textContent = ready
      ? github.selectedRepository + "/" + (state.documentRoot || "docs") + "/assets/"
      : "Connect GitHub and select a repository.";
    const zone = $("imageDropZone");
    if (zone) zone.classList.toggle("is-disabled", !ready || state.busy);
    const choose = $("chooseImages");
    if (choose) choose.disabled = !ready || state.busy;
    const refresh = $("refreshImages");
    if (refresh) refresh.disabled = !ready || state.busy;
  }

  function prettyTitle(image, metadata) {
    if (metadata.title) return metadata.title;
    return image.name.replace(/^\d+_/, "").replace(/_[A-Za-z0-9]{4,8}(?=\.)/, "").replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");
  }

  function selectedImages() {
    const term = $("imageSearch").value.trim().toLowerCase();
    const category = $("categoryFilter").value;
    return state.images.filter(image => {
      const meta = imageMetadata(image.path);
      if (category && (meta.category || "Other") !== category) return false;
      if (!term) return true;
      const haystack = [
        image.name, image.path, meta.title, meta.alt, meta.description,
        meta.category, meta.source, meta.license, ...(meta.tags || [])
      ].join(" ").toLowerCase();
      return haystack.includes(term);
    });
  }

  function makeEmpty(title, description) {
    const box = document.createElement("div");
    box.className = "image-library-empty";
    const strong = document.createElement("strong");
    strong.textContent = title;
    const span = document.createElement("span");
    span.textContent = description;
    box.append(strong, span);
    return box;
  }

  function renderImages() {
    const grid = $("imageGrid");
    if (!grid) return;
    grid.replaceChildren();

    if (!state.ready) {
      grid.appendChild(makeEmpty("Connect GitHub to open your image library.", "Use the GitHub connection controls above to sign in and select a repository."));
      setText("imageCount", "0" + t("image count suffix"));
      return;
    }

    const matches = selectedImages();
    setText("imageCount", matches.length + t("image count suffix"));
    if (!matches.length) {
      grid.appendChild(makeEmpty(
        state.images.length ? "No images match your search." : "No images have been uploaded to this repository yet.",
        state.images.length ? "Try a different search term or category." : "Choose images above to add the first files to this repository."
      ));
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const image of matches) {
      const meta = state.metadata[image.path] || {};
      const card = document.createElement("article");
      card.className = "image-card";

      const preview = document.createElement("div");
      preview.className = "image-card-preview";
      const img = document.createElement("img");
      img.loading = "lazy";
      img.crossOrigin = "use-credentials";
      img.src = window.UWGitHub.imageUrl(image.path);
      img.alt = meta.alt || prettyTitle(image, meta);
      preview.appendChild(img);

      const body = document.createElement("div");
      body.className = "image-card-body";
      const title = document.createElement("h3");
      title.className = "image-card-title";
      title.textContent = prettyTitle(image, meta);
      const filename = document.createElement("div");
      filename.className = "image-card-filename";
      filename.textContent = image.name;

      const tags = document.createElement("div");
      tags.className = "image-card-tags";
      (meta.tags || []).slice(0, 4).forEach(tag => {
        const chip = document.createElement("span");
        chip.className = "image-card-tag";
        chip.textContent = tag;
        tags.appendChild(chip);
      });

      const actions = document.createElement("div");
      actions.className = "image-card-actions";
      const edit = document.createElement("button");
      edit.type = "button";
      edit.textContent = t("Edit details");
      edit.addEventListener("click", () => openDetails(image));
      const copy = document.createElement("button");
      copy.type = "button";
      copy.textContent = t("Copy Markdown");
      copy.addEventListener("click", () => copyMarkdown(image, meta));
      actions.append(edit, copy);
      body.append(title, filename, tags, actions);
      card.append(preview, body);
      fragment.appendChild(card);
    }
    grid.appendChild(fragment);
  }

  async function loadImages() {
    const github = currentGitHubState();
    if (!github || !github.ready) {
      state.ready = false;
      state.images = [];
      state.metadata = {};
      updateTarget();
      setText("imageBrowseStatus", "Connect GitHub and select a repository to browse images.");
      renderImages();
      return;
    }

    state.busy = true;
    updateTarget();
    setText("imageBrowseStatus", "Loading images from the selected repository...");
    try {
      const result = await window.UWGitHub.listImages();
      state.images = Array.isArray(result.images) ? result.images : [];
      state.metadata = result.metadata && typeof result.metadata === "object" && !Array.isArray(result.metadata) ? result.metadata : {};
      state.documentRoot = result.documentRoot || "docs";
      state.assetsPath = result.assetsPath || state.documentRoot + "/assets";
      state.repository = result.repository || github.selectedRepository || "";
      state.ready = true;
      setText("imageBrowseStatus", result.truncated
        ? t("Showing the first 1,500 images. Narrow the repository folder if needed.")
        : t("Stored in") + " " + state.repository + "/" + state.assetsPath + ".");
    } catch (error) {
      state.images = [];
      state.metadata = {};
      state.ready = Boolean(github.ready);
      setText("imageBrowseStatus", t("Could not load images:") + " " + error.message);
    } finally {
      state.busy = false;
      updateTarget();
      renderImages();
    }
  }

  function renderTagSuggestions() {
    const host = $("tagSuggestions");
    if (!host) return;
    host.replaceChildren();

    const existing = [...new Set(
      Object.values(state.metadata)
        .flatMap(record => record && typeof record === "object" && Array.isArray(record.tags) ? record.tags : [])
        .map(tag => String(tag).trim())
        .filter(Boolean)
    )].sort((a, b) => a.localeCompare(b));

    if (!existing.length) return;

    const label = document.createElement("span");
    label.className = "tag-suggestions-label";
    label.textContent = t("Existing tags");
    host.appendChild(label);

    existing.slice(0, 30).forEach(tag => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = tag;
      button.addEventListener("click", () => {
        const input = $("detailsTags");
        const current = input.value.split(",").map(value => value.trim()).filter(Boolean);
        if (!current.some(value => value.toLowerCase() === tag.toLowerCase())) {
          current.push(tag);
          input.value = current.join(", ");
        }
        input.focus();
      });
      host.appendChild(button);
    });
  }

  function openDetails(image) {
    const meta = state.metadata[image.path] || {};
    state.activeImage = image;
    $("detailsPath").value = image.path;
    $("detailsFilePath").textContent = image.path;
    $("detailsPreview").crossOrigin = "use-credentials";
    $("detailsPreview").src = window.UWGitHub.imageUrl(image.path);
    $("detailsPreview").alt = meta.alt || "";
    $("detailsTitle").value = prettyTitle(image, meta);
    $("detailsAlt").value = meta.alt || "";
    $("detailsDescription").value = meta.description || "";
    $("detailsTags").value = (meta.tags || []).join(", ");
    renderTagSuggestions();
    $("detailsCategory").value = meta.category || "Other";
    $("detailsSource").value = meta.source || "";
    $("detailsLicense").value = meta.license || "";
    setText("detailsStatus", "");
    if (!$("imageDetailsDialog").open) $("imageDetailsDialog").showModal();
  }

  function closeDetails() {
    const dialog = $("imageDetailsDialog");
    if (dialog && dialog.open) dialog.close();
    state.activeImage = null;
  }

  async function saveDetails() {
    const image = state.activeImage;
    if (!image) return;
    const button = $("saveImageDetails");
    button.disabled = true;
    setText("detailsStatus", "Saving image details...");
    try {
      const tags = $("detailsTags").value.split(",").map(tag => tag.trim()).filter(Boolean);
      const result = await window.UWGitHub.saveImageMetadata({
        path: image.path,
        title: $("detailsTitle").value.trim(),
        alt: $("detailsAlt").value.trim(),
        description: $("detailsDescription").value.trim(),
        tags,
        category: $("detailsCategory").value,
        source: $("detailsSource").value.trim(),
        license: $("detailsLicense").value.trim()
      });
      state.metadata[image.path] = result.metadata;
      closeDetails();
      renderImages();
      setText("imageBrowseStatus", "Image details saved to the selected repository.");
    } catch (error) {
      setText("detailsStatus", t("Could not save image details:") + " " + error.message);
    } finally {
      button.disabled = false;
    }
  }

  async function copyMarkdown(image, meta) {
    const relativePath = image.path.startsWith(state.documentRoot + "/")
      ? image.path.slice(state.documentRoot.length + 1)
      : image.path;
    const alt = String(meta.alt || prettyTitle(image, meta)).replace(/[\]\r\n]/g, " ").trim();
    const markdown = "![" + alt + "](" + relativePath + ")";
    try {
      await navigator.clipboard.writeText(markdown);
      setText("imageBrowseStatus", "Markdown copied to clipboard.");
    } catch {
      setText("imageBrowseStatus", "Clipboard access was blocked by the browser.");
    }
  }

  async function uploadFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) {
      setText("uploadStatus", t("No image file was selected."));
      return;
    }
    if (state.busy) {
      setText("uploadStatus", t("Another Image Library operation is already in progress."));
      return;
    }
    const github = currentGitHubState();
    if (!github || !github.ready) {
      setText("uploadStatus", "Connect GitHub and select a repository before uploading.");
      return;
    }

    const valid = files.filter(file =>
      ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(file.type) &&
      file.size > 0 && file.size <= 5 * 1024 * 1024
    );
    const rejected = files.length - valid.length;
    if (!valid.length) {
      setText("uploadStatus", "Choose PNG, JPEG, GIF, or WebP images smaller than 5 MB.");
      return;
    }

    state.busy = true;
    updateTarget();
    const choose = $("chooseImages");
    if (choose) choose.disabled = true;
    let uploaded = 0;
    let metadataSaved = 0;
    const errors = [];

    for (const file of valid) {
      setText("uploadStatus", t("Uploading") + " " + (uploaded + 1) + " " + t("of") + " " + valid.length + ": " + file.name);
      try {
        const result = await window.UWGitHub.uploadImage(file);
        uploaded++;
        const title = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
        try {
          await window.UWGitHub.saveImageMetadata({
            path: result.path,
            title,
            alt: title,
            description: "",
            tags: [],
            category: "Other",
            source: "",
            license: ""
          });
          metadataSaved++;
        } catch (metadataError) {
          errors.push(file.name + ": uploaded, but details could not be saved (" + metadataError.message + ")");
        }
      } catch (error) {
        errors.push(file.name + ": " + error.message);
      }
    }

    state.busy = false;
    updateTarget();
    await loadImages();
    const summary = uploaded + " " + t("images uploaded") + "; " + metadataSaved + " " + t("metadata records saved") + ".";
    setText("uploadStatus", summary + (rejected ? " " + rejected + " " + t("files skipped because of type or size") + "." : ""));
    if (errors.length) setText("imageBrowseStatus", errors.join(" · "));
    if (choose) choose.disabled = !state.ready;
  }

  function handleFileInput(event) {
    // Copy the File objects before resetting the input; resetting clears its FileList.
    const files = Array.from(event.target.files || []);
    event.target.value = "";

    if (!files.length) {
      setText("uploadStatus", t("No image file was selected."));
      return;
    }

    setText("uploadStatus", files.length + " " + t("file(s) selected. Starting upload..."));
    uploadFiles(files);
  }

  function setupEvents() {
    $("chooseImages").addEventListener("click", () => $("imageFiles").click());
    $("imageFiles").addEventListener("change", handleFileInput);
    $("imageSearch").addEventListener("input", renderImages);
    $("categoryFilter").addEventListener("change", renderImages);
    $("refreshImages").addEventListener("click", loadImages);
    $("saveImageDetails").addEventListener("click", saveDetails);
    $("cancelImageDetails").addEventListener("click", closeDetails);
    $("closeImageDetails").addEventListener("click", closeDetails);

    const zone = $("imageDropZone");
    zone.addEventListener("click", event => {
      if (event.target.closest("button")) return;
      if (state.ready && !state.busy) $("imageFiles").click();
    });
    zone.addEventListener("keydown", event => {
      if ((event.key === "Enter" || event.key === " ") && state.ready && !state.busy) {
        event.preventDefault();
        $("imageFiles").click();
      }
    });
    ["dragenter", "dragover"].forEach(type => zone.addEventListener(type, event => {
      event.preventDefault();
      if (state.ready && !state.busy) zone.classList.add("is-dragging");
    }));
    ["dragleave", "drop"].forEach(type => zone.addEventListener(type, event => {
      event.preventDefault();
      zone.classList.remove("is-dragging");
    }));
    zone.addEventListener("drop", event => uploadFiles(event.dataTransfer?.files));
    document.addEventListener("uw:github-state-changed", () => {
      if (currentGitHubState()?.ready) {
        setText("uploadStatus", t("GitHub is connected. The selected repository is ready for uploads."));
        loadImages();
      } else {
        state.ready = false;
        updateTarget();
        renderImages();
        setText("uploadStatus", t("Connect GitHub and select a repository before uploading."));
      }
    });
    document.addEventListener("uw:repository-changed", loadImages);
  }

  function initializeImageLibrary() {
    try {
      setupEvents();
      updateTarget();

      if (currentGitHubState()?.ready) {
        setText("uploadStatus", t("GitHub is connected. The selected repository is ready for uploads."));
        loadImages();
      } else {
        setText("uploadStatus", t("Connect GitHub and select a repository before uploading."));
      }
    } catch (error) {
      console.error("Image Library initialization failed:", error);
      setText("uploadStatus", t("Image Library could not start:") + " " + (error.message || String(error)));
      setText("imageBrowseStatus", t("Image Library could not start:") + " " + (error.message || String(error)));
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeImageLibrary, { once: true });
  } else {
    initializeImageLibrary();
  }

  window.addEventListener("error", event => {
    if (event.filename && event.filename.includes("image-library.js")) {
      setText("uploadStatus", t("Image Library script error:") + " " + (event.message || "Unknown error"));
    }
  });
})();
