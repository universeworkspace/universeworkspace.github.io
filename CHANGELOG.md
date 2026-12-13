# Changelog

All notable changes to Markdown Workspace are documented in this file.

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
