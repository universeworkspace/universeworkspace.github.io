# Changelog

All notable changes to Markdown Workspace are documented in this file.

## [1.0.3] - 2026-12-16

### Added
- Added an integrated Image Library picker to the Create editor's Image toolbar button.
- Added repository image browsing, filename and metadata search, and category filtering inside the editor.
- Added an Upload New tab that uploads an image, creates its metadata record, and inserts its Markdown reference at the current cursor position.
- Added optional caption and source lines when inserting an image; missing details are left as editable prompts.
- Added bilingual interface labels for the image picker.

### Improved
- Inserted image paths relative to the selected document folder so shared `assets/` files can be referenced from nested folders.
- Updated the Markdown preview resolver to display shared assets referenced from nested document folders.
- Kept the existing standalone Image Library manager and guide pages unchanged.

## [1.0.2] - 2026-12-16

### Added
- Replaced `/image-library.html` with the functional Image Library manager.
- Preserved the original information page as `/image-library-guide.html`.
- Added image browsing, multi-file upload, metadata editing, category filtering, and client-side search.
- Added repository image listing and image metadata catalog APIs to the Cloudflare Worker source.
- Added bilingual labels for the Image Library interface.

### Improved
- Reused the existing GitHub sign-in and selected-repository workflow.
- Stored images in the selected repository's configured document root under `assets/`.
- Stored image titles, alternative text, descriptions, tags, categories, source, and attribution details in `.image-library.json`.
- Added Image Library Guide links to workspace navigation.

### Deployment note
- The Cloudflare Worker source in `cloudflare/worker.js` must be published to the Worker before the new image-list and metadata endpoints become available.
- Repository-level source changes alone do not deploy the Worker.

## [1.0.1] - 2026-12-15

### Added
- Added the Image Library information page at `/image-library.html`.
- Added Image Library navigation to the home, Create, and Edit pages.
- Documented shared image-library principles, metadata, tag categories, and the required caption/source standard.
- Added English and Korean page translations.

### Notes
- Image catalog search, upload, and repository integration are not enabled in this page-only milestone.
- Document editing and saving remain independent from image storage.

## [1.0.0] - 2026-12-14

This release establishes the project's centralized version and release-history policy.

### Added
- Centralized release metadata in `assets/data/version.json`.
- A shared version display for the workspace pages.
- A dedicated release-history page.
- GitHub repository connection and document management.
- A unified Create workflow for creating new documents and editing selected existing documents.
- Save As support for creating a separate copy of an existing document.
- Document browsing, reading, searching, and section-level editing.

### Improved
- GitHub document search reads the actual contents of repository documents.
- Repository switching protects the currently open document from being saved to a different repository accidentally.
- Switching documents warns before discarding unsaved edits.
- Creating a document prevents accidental overwriting when the target path already exists.
- English and Korean usage guides describe the unified document workflow.

### Versioning policy
- The current release version is maintained in `assets/data/version.json`.
- Every release must have a corresponding entry in this changelog.
- Use Semantic Versioning: MAJOR.MINOR.PATCH.
- Update the version metadata and changelog together in the same release change.
