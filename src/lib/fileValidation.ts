export const DEFAULT_MAX_UPLOAD_MB = 20;
export const MIN_UPLOAD_LIMIT_MB = 1;
export const MAX_UPLOAD_LIMIT_MB = 50;

export const ALLOWED_EXTENSIONS = [
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "svg",
  "pdf",
] as const;

export type AllowedExtension = (typeof ALLOWED_EXTENSIONS)[number];

export const ALLOWED_MIME_TYPES: Record<AllowedExtension, string[]> = {
  png: ["image/png"],
  jpg: ["image/jpeg"],
  jpeg: ["image/jpeg"],
  webp: ["image/webp"],
  gif: ["image/gif"],
  svg: ["image/svg+xml", "text/xml", "application/xml"],
  pdf: ["application/pdf"],
};

export const CANONICAL_MIME_BY_EXT: Record<AllowedExtension, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  pdf: "application/pdf",
};

export const BLOCKED_EXTENSIONS = new Set([
  "exe",
  "dll",
  "bat",
  "cmd",
  "sh",
  "bash",
  "ps1",
  "msi",
  "app",
  "dmg",
  "deb",
  "rpm",
  "js",
  "mjs",
  "cjs",
  "ts",
  "jsx",
  "tsx",
  "html",
  "htm",
  "xhtml",
  "php",
  "py",
  "rb",
  "pl",
  "jar",
  "apk",
  "scr",
  "com",
  "vbs",
]);

export function getFileExtension(filename: string): string {
  const clean = filename.trim().split("?")[0].split("#")[0];
  const lastDot = clean.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === clean.length - 1) return "";
  return clean.slice(lastDot + 1).toLowerCase();
}

export function isAllowedExtension(ext: string): ext is AllowedExtension {
  return (ALLOWED_EXTENSIONS as readonly string[]).includes(ext);
}

export function sanitizeFilename(filename: string): string {
  const base = filename.replace(/[/\\?%*:|"<>]/g, "_").replace(/\s+/g, " ").trim();
  return base.slice(0, 180) || "design";
}

export function deriveTitleFromFilename(filename: string): string {
  const clean = sanitizeFilename(filename);
  const dot = clean.lastIndexOf(".");
  const stem = dot > 0 ? clean.slice(0, dot) : clean;
  return stem.replace(/[_-]+/g, " ").trim().slice(0, 120) || "Untitled Design";
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function isValidUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function validateClientFile(
  file: File,
  maxUploadMb: number = DEFAULT_MAX_UPLOAD_MB,
): { ok: true; ext: AllowedExtension; mimeType: string } | { ok: false; error: string } {
  const ext = getFileExtension(file.name);
  if (!ext || BLOCKED_EXTENSIONS.has(ext)) {
    return { ok: false, error: `Unsupported or blocked file format (${file.name}).` };
  }
  if (!isAllowedExtension(ext)) {
    return {
      ok: false,
      error: `".${ext}" is not supported. Allowed: PNG, JPG, JPEG, WEBP, GIF, SVG, PDF.`,
    };
  }
  if (file.size <= 0) {
    return { ok: false, error: `"${file.name}" is empty.` };
  }
  const maxBytes = maxUploadMb * 1024 * 1024;
  if (file.size > maxBytes) {
    return {
      ok: false,
      error: `"${file.name}" (${formatBytes(file.size)}) exceeds the ${maxUploadMb} MB limit.`,
    };
  }
  const declaredMime = (file.type || "").toLowerCase();
  const allowedMimes = ALLOWED_MIME_TYPES[ext];
  if (declaredMime && !allowedMimes.includes(declaredMime)) {
    // Allow browsers that report empty MIME for .svg or .webp, but reject clear mismatches
    return {
      ok: false,
      error: `MIME type "${declaredMime}" does not match ".${ext}" file extension.`,
    };
  }
  return { ok: true, ext, mimeType: CANONICAL_MIME_BY_EXT[ext] };
}
