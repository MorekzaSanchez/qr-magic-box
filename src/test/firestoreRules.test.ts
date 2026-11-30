import { describe, expect, it } from "vitest";
import blueprint from "../../firebase-blueprint.json";

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const ALLOWED_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/svg+xml",
  "application/pdf",
]);
const ALLOWED_EXT = new Set(["png", "jpg", "jpeg", "webp", "gif", "svg", "pdf"]);

function validateHostedFilePayload(
  docId: string,
  payload: Record<string, unknown>,
  authUid: string | null,
  emailVerified: boolean,
): { ok: boolean; reason?: string } {
  if (!authUid || !emailVerified) return { ok: false, reason: "PERMISSION_DENIED: unverified" };
  if (!VALID_ID_RE.test(docId)) return { ok: false, reason: "PERMISSION_DENIED: bad docId" };

  const requiredKeys = Object.keys(blueprint.entities.HostedFile.properties);
  const payloadKeys = Object.keys(payload);
  for (const k of requiredKeys) {
    if (!payloadKeys.includes(k)) return { ok: false, reason: `PERMISSION_DENIED: missing ${k}` };
  }
  for (const k of payloadKeys) {
    if (!requiredKeys.includes(k)) return { ok: false, reason: `PERMISSION_DENIED: ghost key ${k}` };
  }

  if (payload.id !== docId || payload.userId !== authUid) {
    return { ok: false, reason: "PERMISSION_DENIED: identity mismatch" };
  }
  if (typeof payload.title !== "string" || payload.title.length < 1 || payload.title.length > 120) {
    return { ok: false, reason: "PERMISSION_DENIED: title bounds" };
  }
  if (!ALLOWED_MIME.has(String(payload.mimeType)) || !ALLOWED_EXT.has(String(payload.fileExtension))) {
    return { ok: false, reason: "PERMISSION_DENIED: disallowed type" };
  }
  if (typeof payload.fileSize !== "number" || payload.fileSize <= 0 || payload.fileSize > 52428800) {
    return { ok: false, reason: "PERMISSION_DENIED: fileSize bounds" };
  }
  return { ok: true };
}

describe("Firestore Rules Dirty Dozen Invariants", () => {
  const validPayload = {
    id: "550e8400-e29b-41d4-a716-446655440000",
    userId: "user_abc123",
    title: "Restaurant Menu",
    description: "Spring 2026 menu",
    originalFilename: "menu.pdf",
    storagePath: "hosted/user_abc123/550e8400-e29b-41d4-a716-446655440000/v1-menu.pdf",
    mimeType: "application/pdf",
    fileExtension: "pdf",
    fileSize: 204800,
    visibility: "public",
    version: 1,
    hostedUrl: "https://qrforge.app/file/550e8400-e29b-41d4-a716-446655440000",
    metadata: {
      firebaseProjectId: "qr-forge-35c5c",
      firestoreDatabaseId: "ai-studio-qrmagicbox-31865e4c-a5e2-480a-874c-5132c2374df4",
      sha256: "abc123",
      source: "cloudsql-sync",
    },
    createdAt: "2026-11-30T00:00:00Z",
    updatedAt: "2026-11-30T00:00:00Z",
  };

  it("accepts a valid HostedFile payload for a verified owner", () => {
    expect(validateHostedFilePayload(validPayload.id, validPayload, "user_abc123", true).ok).toBe(
      true,
    );
  });

  it("rejects identity spoofing, unverified email, ghost fields, bad IDs, oversized titles, and bad MIME types", () => {
    expect(validateHostedFilePayload(validPayload.id, { ...validPayload, userId: "attacker" }, "user_abc123", true).ok).toBe(false);
    expect(validateHostedFilePayload(validPayload.id, validPayload, "user_abc123", false).ok).toBe(false);
    expect(validateHostedFilePayload(validPayload.id, { ...validPayload, isAdmin: true }, "user_abc123", true).ok).toBe(false);
    expect(validateHostedFilePayload("bad.id$123", validPayload, "user_abc123", true).ok).toBe(false);
    expect(validateHostedFilePayload(validPayload.id, { ...validPayload, title: "x".repeat(500) }, "user_abc123", true).ok).toBe(false);
    expect(validateHostedFilePayload(validPayload.id, { ...validPayload, mimeType: "application/x-msdownload" }, "user_abc123", true).ok).toBe(false);
  });
});
