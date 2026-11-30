# QR Forge: Hosted Designs

## Current state
QR Forge is a single-page React/Vite app. QR generation uses the existing `qrcode` package and already supports PNG, SVG, PDF, colors, styles, and logo overlays. There is no sign-in, cloud database, or file storage; scan history is local browser storage.

## Build plan
1. Enable Lovable Cloud and add account sign-in for file ownership, without creating an additional profile table unless requested.
2. Create a private storage bucket and `hosted_files` metadata table with owner-scoped management, public-only viewer access, safe file-type limits, and a configurable 20 MB default upload limit.
3. Add a hosted-design workspace with drag/drop and multi-file upload, previews, validation/progress/cancel, recent files, search/filters/sorting, and edit/replace/delete actions. Keep stable `/file/:id` links when replacing files.
4. Add a public, responsive `/file/:id` viewer that serves images and PDFs through authorized short-lived storage access while keeping the QR destination itself stable; prevent SVG scripts from executing in the viewer.
5. Reuse the current QR generator and its export/customization controls for each hosted URL, with copy/share/download/preview actions and direct handoff to QR customization.
6. Integrate navigation without changing the existing generator and scanner; verify uploads, public viewing, management permissions, QR generation, and mobile layouts.

## Technical details
- Keep actual file bytes in private cloud storage, not browser storage or database rows. Save only file metadata and a stable app route in `hosted_files`.
- Public files are viewable without sign-in through the app route; private files require the owner to sign in. Metadata edits, replacement, and deletion are owner-only.
- Validate extensions, MIME types, file size, and metadata in the interface and enforce storage-level size/type policies. Use unique owner-scoped object paths and sanitize display names.
- Preserve the existing QR rendering engine and customization state; pass hosted URLs into that flow rather than maintaining a second generator.
- Use Cloud-managed sign-in and avoid exposing service credentials in the browser. Cloud usage is subject to the workspace/project plan.
