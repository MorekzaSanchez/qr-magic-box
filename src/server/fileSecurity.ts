import crypto from "node:crypto";
import {
  ALLOWED_MIME_TYPES,
  BLOCKED_EXTENSIONS,
  CANONICAL_MIME_BY_EXT,
  getFileExtension,
  isAllowedExtension,
  sanitizeFilename,
  type AllowedExtension,
} from "../lib/fileValidation.ts";

export interface ValidatedUpload {
  safeFilename: string;
  extension: AllowedExtension;
  mimeType: string;
  buffer: Buffer;
  size: number;
  sha256: string;
}

function hasExecutableMagic(buf: Buffer): boolean {
  if (buf.length < 2) return false;
  // PE/DOS executable (MZ)
  if (buf[0] === 0x4d && buf[1] === 0x5a) return true;
  // ELF binary (\x7fELF)
  if (buf.length >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) {
    return true;
  }
  // Shebang script (#!)
  if (buf[0] === 0x23 && buf[1] === 0x21) return true;
  // ZIP / JAR / APK / Office macro container (PK\x03\x04)
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    return true;
  }
  // Mach-O binaries
  if (buf.length >= 4) {
    const hex4 = buf.subarray(0, 4).toString("hex");
    if (["feedface", "feedfacf", "cefaedfe", "cffaedfe", "cafebabe"].includes(hex4)) {
      return true;
    }
  }
  return false;
}

function matchesMagicBytes(ext: AllowedExtension, buf: Buffer): boolean {
  switch (ext) {
    case "png":
      return (
        buf.length >= 8 &&
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47 &&
        buf[4] === 0x0d &&
        buf[5] === 0x0a &&
        buf[6] === 0x1a &&
        buf[7] === 0x0a
      );
    case "jpg":
    case "jpeg":
      return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    case "gif": {
      if (buf.length < 6) return false;
      const head = buf.subarray(0, 6).toString("ascii");
      return head === "GIF87a" || head === "GIF89a";
    }
    case "webp":
      return (
        buf.length >= 12 &&
        buf.subarray(0, 4).toString("ascii") === "RIFF" &&
        buf.subarray(8, 12).toString("ascii") === "WEBP"
      );
    case "pdf": {
      const head = buf.subarray(0, Math.min(buf.length, 1024)).toString("latin1");
      return head.includes("%PDF-");
    }
    case "svg": {
      // Must be valid printable text containing an <svg element and not HTML/PHP
      if (buf.includes(0x00)) return false;
      const sample = buf.subarray(0, Math.min(buf.length, 8192)).toString("utf8").trimStart();
      const lower = sample.toLowerCase();
      if (lower.includes("<?php") || lower.includes("<!doctype html") || lower.startsWith("<html")) {
        return false;
      }
      return /<svg[\s>]/i.test(buf.toString("utf8"));
    }
  }
}

export function sanitizeSvgContent(rawSvg: string): string {
  let clean = rawSvg;

  // Remove XML/HTML dangerous elements
  const dangerousTags = [
    "script",
    "foreignObject",
    "iframe",
    "object",
    "embed",
    "applet",
    "meta",
    "base",
    "link",
  ];
  for (const tag of dangerousTags) {
    const pairRegex = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, "gi");
    const selfRegex = new RegExp(`<${tag}\\b[^>]*\\/?>`, "gi");
    clean = clean.replace(pairRegex, "").replace(selfRegex, "");
  }

  // Strip inline event handler attributes (onload=, onclick=, onerror=, etc.)
  clean = clean.replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");

  // Strip javascript:/vbscript:/unsafe data URIs in href, xlink:href, src, action, formaction
  clean = clean.replace(
    /(\b(?:xlink:)?(?:href|src|action|formaction)\s*=\s*)(["'])\s*(?:javascript:|vbscript:|data:text\/html|data:application\/javascript)[\s\S]*?\2/gi,
    '$1$2#$2',
  );

  // Strip CSS expression() and url(javascript:...) inside style attributes or <style> blocks
  clean = clean.replace(/expression\s*\([^)]*\)/gi, "none");
  clean = clean.replace(/url\s*\(\s*(['"]?)\s*(?:javascript:|vbscript:)[^)]*\)/gi, "none");

  return clean;
}

export function validateAndPrepareUpload(params: {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
  maxUploadBytes: number;
}): ValidatedUpload {
  const safeFilename = sanitizeFilename(params.originalname);
  const ext = getFileExtension(safeFilename);

  if (!ext || BLOCKED_EXTENSIONS.has(ext) || !isAllowedExtension(ext)) {
    throw new Error("Unsupported or blocked file format. Allowed: PNG, JPG, JPEG, WEBP, GIF, SVG, PDF.");
  }

  if (!params.buffer || params.buffer.length === 0) {
    throw new Error("Uploaded file is empty.");
  }

  if (params.buffer.length > params.maxUploadBytes) {
    throw new Error(`File exceeds maximum allowed size (${Math.round(params.maxUploadBytes / (1024 * 1024))} MB).`);
  }

  const declaredMime = (params.mimetype || "").toLowerCase();
  if (declaredMime && declaredMime !== "application/octet-stream") {
    if (!ALLOWED_MIME_TYPES[ext].includes(declaredMime)) {
      throw new Error(`File MIME type "${declaredMime}" does not match ".${ext}" extension.`);
    }
  }

  if (hasExecutableMagic(params.buffer)) {
    throw new Error("Executable or archive binaries are strictly rejected.");
  }

  if (!matchesMagicBytes(ext, params.buffer)) {
    throw new Error(`File contents do not match a valid .${ext.toUpperCase()} document.`);
  }

  let finalBuffer = params.buffer;
  if (ext === "svg") {
    const sanitized = sanitizeSvgContent(params.buffer.toString("utf8"));
    if (!/<svg[\s>]/i.test(sanitized)) {
      throw new Error("SVG file did not contain a valid <svg> root element after sanitization.");
    }
    finalBuffer = Buffer.from(sanitized, "utf8");
  }

  const sha256 = crypto.createHash("sha256").update(finalBuffer).digest("hex");

  return {
    safeFilename,
    extension: ext,
    mimeType: CANONICAL_MIME_BY_EXT[ext],
    buffer: finalBuffer,
    size: finalBuffer.length,
    sha256,
  };
}
