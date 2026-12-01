import "dotenv/config";
import express from "express";
import multer from "multer";
import path from "node:path";
import { createServer as createViteServer } from "vite";
import {
  DEFAULT_MAX_UPLOAD_MB,
  MAX_UPLOAD_LIMIT_MB,
  MIN_UPLOAD_LIMIT_MB,
  deriveTitleFromFilename,
  isValidUuid,
} from "./src/lib/fileValidation.ts";
import { validateAndPrepareUpload } from "./src/server/fileSecurity.ts";
import { optionalAuth, requireAuth, type AuthRequest } from "./src/middleware/auth.ts";
import { getUserSettings, updateUserUploadLimit } from "./src/db/users.ts";
import {
  addHostedFileItems,
  createHostedFile,
  deleteHostedFile,
  getHostedFileBlob,
  getHostedFileById,
  getUserAnalytics,
  listUserHostedFiles,
  recordFileEvent,
  removeHostedFileItem,
  replaceHostedFileContent,
  updateHostedFileMetadata,
  type CreateFileAttachmentInput,
  type FileEventType,
  type FileFilter,
  type FileSort,
  type FileVisibility,
} from "./src/db/files.ts";

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "1mb" }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_LIMIT_MB * 1024 * 1024,
    files: 25,
  },
});

const multiUploadMiddleware = upload.fields([
  { name: "file", maxCount: 1 },
  { name: "files", maxCount: 25 },
]);

function extractUploadedFiles(req: express.Request): Express.Multer.File[] {
  if (req.file) return [req.file];
  const filesField = req.files as Record<string, Express.Multer.File[]> | Express.Multer.File[] | undefined;
  if (!filesField) return [];
  if (Array.isArray(filesField)) return filesField;
  return [...(filesField.files ?? []), ...(filesField.file ?? [])];
}

function normalizeOrigin(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function isLocalHostname(host: string): boolean {
  const hostname = host.split(":")[0].toLowerCase();
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

function getRequestOrigin(req: express.Request): string {
  const protoHeader = req.headers["x-forwarded-proto"];
  const rawProto = typeof protoHeader === "string" ? protoHeader.split(",")[0].trim() : req.protocol;
  const hostHeader = req.headers["x-forwarded-host"] || req.get("host");
  const host = typeof hostHeader === "string" ? hostHeader.split(",")[0].trim() : "localhost:3000";
  const proto = !isLocalHostname(host) ? "https" : rawProto || "http";
  return `${proto}://${host}`;
}

function getPublicOrigin(req: express.Request): string {
  const requestOrigin = getRequestOrigin(req);
  const configuredRaw = process.env.PUBLIC_APP_URL?.trim();
  if (!configuredRaw) return requestOrigin;

  const normalized = normalizeOrigin(configuredRaw);
  try {
    const configuredHost = new URL(normalized).host.toLowerCase();
    const requestHost = new URL(requestOrigin).host.toLowerCase();
    // If PUBLIC_APP_URL points to a static Vercel host while this Express server
    // is running on a different host (e.g. Cloud Run / localhost), keep the active
    // server origin so scanned QR links resolve to the server holding the files.
    if (configuredHost.endsWith(".vercel.app") && configuredHost !== requestHost) {
      return requestOrigin;
    }
  } catch {
    return requestOrigin;
  }
  return normalized;
}

function serializeFile(file: Awaited<ReturnType<typeof getHostedFileById>>, origin: string) {
  if (!file) return null;
  const rawItems =
    file.items && file.items.length > 0
      ? file.items
      : [
          {
            itemId: file.id,
            originalFilename: file.originalFilename,
            storagePath: file.storagePath,
            mimeType: file.mimeType,
            fileExtension: file.fileExtension,
            fileSize: Number(file.fileSize),
            sha256: "",
            order: 0,
            createdAt: file.createdAt,
          },
        ];

  const items = rawItems.map((item) => ({
    itemId: item.itemId,
    originalFilename: item.originalFilename,
    storagePath: item.storagePath,
    mimeType: item.mimeType,
    fileExtension: item.fileExtension,
    fileSize: Number(item.fileSize),
    sha256: item.sha256,
    order: item.order,
    contentUrl: `/api/public/files/${file.id}/content?itemId=${encodeURIComponent(item.itemId)}&v=${file.version}`,
    createdAt: item.createdAt,
  }));

  return {
    id: file.id,
    userId: file.userId,
    title: file.title,
    description: file.description,
    originalFilename: file.originalFilename,
    storagePath: file.storagePath,
    mimeType: file.mimeType,
    fileExtension: file.fileExtension,
    fileSize: Number(file.fileSize),
    visibility: file.visibility as FileVisibility,
    version: file.version,
    viewCount: file.viewCount,
    downloadCount: file.downloadCount,
    qrScanCount: file.qrScanCount,
    hostedUrl: `${origin}/file/${file.id}`,
    contentUrl: `/api/public/files/${file.id}/content?v=${file.version}`,
    itemCount: items.length,
    items,
    createdAt: file.createdAt,
    updatedAt: file.updatedAt,
  };
}

function getUploadErrorStatus(msg: string): number {
  return msg.includes("Unsupported") ||
    msg.includes("exceeds") ||
    msg.includes("Executable") ||
    msg.includes("does not match") ||
    msg.includes("empty") ||
    msg.includes("SVG") ||
    msg.includes("Maximum") ||
    msg.includes("supports up to") ||
    msg.includes("Cannot remove")
    ? 400
    : 500;
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/api/settings", requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser ?? (await getUserSettings(req.user!.uid));
    res.json({
      maxUploadSizeMb: user?.maxUploadSizeMb ?? DEFAULT_MAX_UPLOAD_MB,
      minUploadSizeMb: MIN_UPLOAD_LIMIT_MB,
      maxConfigurableUploadSizeMb: MAX_UPLOAD_LIMIT_MB,
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : "Failed to load settings.";
    res.status(500).json({ error: msg });
  }
});

app.patch("/api/settings", requireAuth, async (req: AuthRequest, res) => {
  try {
    const rawLimit = Number(req.body?.maxUploadSizeMb);
    if (!Number.isFinite(rawLimit) || rawLimit < MIN_UPLOAD_LIMIT_MB || rawLimit > MAX_UPLOAD_LIMIT_MB) {
      return res.status(400).json({
        error: `Upload limit must be between ${MIN_UPLOAD_LIMIT_MB} MB and ${MAX_UPLOAD_LIMIT_MB} MB.`,
      });
    }
    const updated = await updateUserUploadLimit(req.user!.uid, rawLimit);
    return res.json({
      maxUploadSizeMb: updated?.maxUploadSizeMb ?? DEFAULT_MAX_UPLOAD_MB,
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : "Failed to update settings.";
    return res.status(500).json({ error: msg });
  }
});

app.get("/api/files", requireAuth, async (req: AuthRequest, res) => {
  try {
    const search = typeof req.query.search === "string" ? req.query.search : undefined;
    const filterRaw = typeof req.query.filter === "string" ? req.query.filter : "all";
    const sortRaw = typeof req.query.sort === "string" ? req.query.sort : "newest";
    const page = Number(req.query.page) || 1;
    const pageSize = Number(req.query.pageSize) || 12;

    const allowedFilters: FileFilter[] = ["all", "images", "pdfs", "recent", "public", "private"];
    const allowedSorts: FileSort[] = ["newest", "oldest", "name", "largest", "smallest"];

    const filter = allowedFilters.includes(filterRaw as FileFilter) ? (filterRaw as FileFilter) : "all";
    const sort = allowedSorts.includes(sortRaw as FileSort) ? (sortRaw as FileSort) : "newest";

    const result = await listUserHostedFiles({
      userId: req.user!.uid,
      search,
      filter,
      sort,
      page,
      pageSize,
    });

    const origin = getPublicOrigin(req);
    res.json({
      items: result.items.map((item) => serializeFile(item, origin)),
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
      totalPages: result.totalPages,
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : "Failed to list files.";
    res.status(500).json({ error: msg });
  }
});

app.post("/api/files", requireAuth, multiUploadMiddleware, async (req: AuthRequest, res) => {
  try {
    const uploaded = extractUploadedFiles(req);
    if (uploaded.length === 0) {
      return res.status(400).json({ error: "No file provided." });
    }

    const userLimitMb = req.dbUser?.maxUploadSizeMb ?? DEFAULT_MAX_UPLOAD_MB;
    const maxUploadBytes = userLimitMb * 1024 * 1024;

    const attachments: CreateFileAttachmentInput[] = uploaded.map((f) => {
      const validated = validateAndPrepareUpload({
        originalname: f.originalname,
        mimetype: f.mimetype,
        buffer: f.buffer,
        maxUploadBytes,
      });
      return {
        originalFilename: validated.safeFilename,
        mimeType: validated.mimeType,
        fileExtension: validated.extension,
        fileSize: validated.size,
        buffer: validated.buffer,
        sha256: validated.sha256,
      };
    });

    const primary = attachments[0];
    const rawTitle = typeof req.body?.title === "string" ? req.body.title.trim() : "";
    const title = rawTitle.slice(0, 120) || deriveTitleFromFilename(primary.originalFilename);
    const description =
      typeof req.body?.description === "string" ? req.body.description.trim().slice(0, 1000) : "";
    const visibility: FileVisibility = req.body?.visibility === "private" ? "private" : "public";

    const created = await createHostedFile({
      userId: req.user!.uid,
      title,
      description,
      originalFilename: primary.originalFilename,
      mimeType: primary.mimeType,
      fileExtension: primary.fileExtension,
      fileSize: attachments.reduce((sum, a) => sum + a.fileSize, 0),
      visibility,
      buffer: primary.buffer,
      sha256: primary.sha256,
      attachments,
    });

    const origin = getPublicOrigin(req);
    return res.status(201).json({ file: serializeFile(created, origin) });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : "File upload failed.";
    return res.status(getUploadErrorStatus(msg)).json({ error: msg });
  }
});

app.post("/api/files/:id/items", requireAuth, multiUploadMiddleware, async (req: AuthRequest, res) => {
  const { id } = req.params;
  if (!isValidUuid(id)) {
    return res.status(400).json({ error: "Invalid file ID." });
  }
  try {
    const existing = await getHostedFileById(id);
    if (!existing) {
      return res.status(404).json({ error: "Hosted file not found." });
    }
    if (existing.userId !== req.user!.uid) {
      return res.status(403).json({ error: "You do not have permission to modify this file." });
    }

    const uploaded = extractUploadedFiles(req);
    if (uploaded.length === 0) {
      return res.status(400).json({ error: "No files provided." });
    }

    const userLimitMb = req.dbUser?.maxUploadSizeMb ?? DEFAULT_MAX_UPLOAD_MB;
    const maxUploadBytes = userLimitMb * 1024 * 1024;

    const attachments: CreateFileAttachmentInput[] = uploaded.map((f) => {
      const validated = validateAndPrepareUpload({
        originalname: f.originalname,
        mimetype: f.mimetype,
        buffer: f.buffer,
        maxUploadBytes,
      });
      return {
        originalFilename: validated.safeFilename,
        mimeType: validated.mimeType,
        fileExtension: validated.extension,
        fileSize: validated.size,
        buffer: validated.buffer,
        sha256: validated.sha256,
      };
    });

    const updated = await addHostedFileItems({
      id,
      userId: req.user!.uid,
      attachments,
    });
    const origin = getPublicOrigin(req);
    return res.status(200).json({ file: serializeFile(updated, origin) });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : "Failed to add files.";
    return res.status(getUploadErrorStatus(msg)).json({ error: msg });
  }
});

app.delete("/api/files/:id/items/:itemId", requireAuth, async (req: AuthRequest, res) => {
  const { id, itemId } = req.params;
  if (!isValidUuid(id) || !isValidUuid(itemId)) {
    return res.status(400).json({ error: "Invalid file or item ID." });
  }
  try {
    const existing = await getHostedFileById(id);
    if (!existing) {
      return res.status(404).json({ error: "Hosted file not found." });
    }
    if (existing.userId !== req.user!.uid) {
      return res.status(403).json({ error: "You do not have permission to modify this file." });
    }

    const updated = await removeHostedFileItem({ id, itemId, userId: req.user!.uid });
    if (!updated) {
      return res.status(404).json({ error: "Attachment not found in this host." });
    }
    const origin = getPublicOrigin(req);
    return res.json({ file: serializeFile(updated, origin) });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : "Failed to remove item.";
    return res.status(getUploadErrorStatus(msg)).json({ error: msg });
  }
});

app.patch("/api/files/:id", requireAuth, async (req: AuthRequest, res) => {
  const { id } = req.params;
  if (!isValidUuid(id)) {
    return res.status(400).json({ error: "Invalid file ID." });
  }
  try {
    const existing = await getHostedFileById(id);
    if (!existing) {
      return res.status(404).json({ error: "Hosted file not found." });
    }
    if (existing.userId !== req.user!.uid) {
      return res.status(403).json({ error: "You do not have permission to modify this file." });
    }

    const title = typeof req.body?.title === "string" ? req.body.title.trim().slice(0, 120) : undefined;
    const description =
      typeof req.body?.description === "string" ? req.body.description.trim().slice(0, 1000) : undefined;
    const visibility =
      req.body?.visibility === "public" || req.body?.visibility === "private"
        ? (req.body.visibility as FileVisibility)
        : undefined;

    if (title !== undefined && !title) {
      return res.status(400).json({ error: "Title cannot be empty." });
    }

    const updated = await updateHostedFileMetadata(id, req.user!.uid, {
      title,
      description,
      visibility,
    });
    const origin = getPublicOrigin(req);
    return res.json({ file: serializeFile(updated, origin) });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : "Failed to update file.";
    return res.status(500).json({ error: msg });
  }
});

app.put("/api/files/:id/replace", requireAuth, upload.single("file"), async (req: AuthRequest, res) => {
  const { id } = req.params;
  if (!isValidUuid(id)) {
    return res.status(400).json({ error: "Invalid file ID." });
  }
  try {
    const existing = await getHostedFileById(id);
    if (!existing) {
      return res.status(404).json({ error: "Hosted file not found." });
    }
    if (existing.userId !== req.user!.uid) {
      return res.status(403).json({ error: "You do not have permission to replace this file." });
    }
    if (!req.file) {
      return res.status(400).json({ error: "No replacement file provided." });
    }

    const itemIdRaw =
      typeof req.body?.itemId === "string"
        ? req.body.itemId
        : typeof req.query.itemId === "string"
        ? req.query.itemId
        : undefined;
    if (itemIdRaw && !isValidUuid(itemIdRaw)) {
      return res.status(400).json({ error: "Invalid item ID." });
    }

    const userLimitMb = req.dbUser?.maxUploadSizeMb ?? DEFAULT_MAX_UPLOAD_MB;
    const validated = validateAndPrepareUpload({
      originalname: req.file.originalname,
      mimetype: req.file.mimetype,
      buffer: req.file.buffer,
      maxUploadBytes: userLimitMb * 1024 * 1024,
    });

    const updated = await replaceHostedFileContent({
      id,
      userId: req.user!.uid,
      itemId: itemIdRaw,
      originalFilename: validated.safeFilename,
      mimeType: validated.mimeType,
      fileExtension: validated.extension,
      fileSize: validated.size,
      buffer: validated.buffer,
      sha256: validated.sha256,
    });

    const origin = getPublicOrigin(req);
    return res.json({ file: serializeFile(updated, origin) });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : "Failed to replace file.";
    return res.status(getUploadErrorStatus(msg)).json({ error: msg });
  }
});

app.delete("/api/files/:id", requireAuth, async (req: AuthRequest, res) => {
  const { id } = req.params;
  if (!isValidUuid(id)) {
    return res.status(400).json({ error: "Invalid file ID." });
  }
  try {
    const existing = await getHostedFileById(id);
    if (!existing) {
      return res.status(404).json({ error: "Hosted file not found." });
    }
    if (existing.userId !== req.user!.uid) {
      return res.status(403).json({ error: "You do not have permission to delete this file." });
    }
    await deleteHostedFile(id, req.user!.uid);
    return res.json({ deleted: true, id });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : "Failed to delete file.";
    return res.status(500).json({ error: msg });
  }
});

app.get("/api/analytics", requireAuth, async (req: AuthRequest, res) => {
  try {
    const data = await getUserAnalytics(req.user!.uid);
    return res.json(data);
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : "Failed to load analytics.";
    return res.status(500).json({ error: msg });
  }
});

// Public / Owner-Authorized File Viewer Endpoints
app.get("/api/public/files/:id", optionalAuth, async (req: AuthRequest, res) => {
  const { id } = req.params;
  if (!isValidUuid(id)) {
    return res.status(404).json({ error: "Hosted design not found." });
  }
  try {
    const file = await getHostedFileById(id);
    if (!file) {
      return res.status(404).json({ error: "Hosted design not found." });
    }
    const isOwner = Boolean(req.user && req.user.uid === file.userId);
    if (file.visibility !== "public" && !isOwner) {
      return res.status(403).json({
        error: req.user
          ? "This design is private and belongs to another account."
          : "This design is private. Sign in as the owner to view it.",
        requiresAuth: !req.user,
      });
    }
    const origin = getPublicOrigin(req);
    return res.json({
      file: serializeFile(file, origin),
      isOwner,
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : "Failed to load hosted design.";
    return res.status(500).json({ error: msg });
  }
});

app.get("/api/public/files/:id/content", optionalAuth, async (req: AuthRequest, res) => {
  const { id } = req.params;
  if (!isValidUuid(id)) {
    return res.status(404).json({ error: "File not found." });
  }
  const itemIdRaw = typeof req.query.itemId === "string" ? req.query.itemId : undefined;
  if (itemIdRaw && !isValidUuid(itemIdRaw)) {
    return res.status(404).json({ error: "Attachment not found." });
  }

  try {
    const file = await getHostedFileById(id);
    if (!file) {
      return res.status(404).json({ error: "File not found." });
    }
    const isOwner = Boolean(req.user && req.user.uid === file.userId);
    if (file.visibility !== "public" && !isOwner) {
      return res.status(403).json({ error: "Private file access denied." });
    }

    const blob = await getHostedFileBlob(id, itemIdRaw);
    if (!blob) {
      return res.status(404).json({ error: "File bytes missing." });
    }

    const effectiveMime = blob.mimeType || file.mimeType;
    const effectiveFilename = blob.originalFilename || file.originalFilename;
    const forceDownload = req.query.download === "1";
    const safeDownloadName = effectiveFilename.replace(/["\r\n]/g, "_");

    res.setHeader("Content-Type", effectiveMime);
    res.setHeader("Content-Length", String(blob.content.length));
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("ETag", `"${blob.sha256}-v${file.version}"`);
    res.setHeader(
      "Cache-Control",
      file.visibility === "private" ? "no-store" : "public, max-age=60, must-revalidate",
    );
    res.setHeader(
      "Content-Disposition",
      `${forceDownload ? "attachment" : "inline"}; filename="${safeDownloadName}"`,
    );

    if (effectiveMime === "image/svg+xml") {
      res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline';");
    }

    return res.send(blob.content);
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : "Failed to stream file.";
    return res.status(500).json({ error: msg });
  }
});

app.post("/api/public/files/:id/events", optionalAuth, async (req: AuthRequest, res) => {
  const { id } = req.params;
  if (!isValidUuid(id)) {
    return res.status(404).json({ error: "File not found." });
  }
  const eventType = req.body?.eventType;
  if (eventType !== "view" && eventType !== "download" && eventType !== "qr_scan") {
    return res.status(400).json({ error: "Invalid event type." });
  }

  try {
    const file = await getHostedFileById(id);
    if (!file) {
      return res.status(404).json({ error: "File not found." });
    }
    const isOwner = Boolean(req.user && req.user.uid === file.userId);
    if (file.visibility !== "public" && !isOwner) {
      return res.status(403).json({ error: "Access denied." });
    }

    await recordFileEvent({
      fileId: id,
      eventType: eventType as FileEventType,
      referrer: typeof req.headers.referer === "string" ? req.headers.referer : null,
      userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : null,
    });
    return res.json({ recorded: true });
  } catch {
    return res.status(500).json({ error: "Failed to record event." });
  }
});

// Multer & API error handler
app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({
        error: `File exceeds maximum server upload size (${MAX_UPLOAD_LIMIT_MB} MB).`,
      });
    }
    return res.status(400).json({ error: err.message });
  }
  if (req.path.startsWith("/api/")) {
    console.error("API error:", err);
    return res.status(500).json({ error: "Internal server error." });
  }
  return next(err);
});

async function startServer() {
  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === "production";

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(port, "0.0.0.0", () => {
    console.log(`QR Forge server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
