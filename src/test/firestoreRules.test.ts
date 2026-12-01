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

  const requiredKeys = blueprint.entities.HostedFile.required;
  const allowedKeys = Object.keys(blueprint.entities.HostedFile.properties);
  const payloadKeys = Object.keys(payload);
  for (const k of requiredKeys) {
    if (!payloadKeys.includes(k)) return { ok: false, reason: `PERMISSION_DENIED: missing ${k}` };
  }
  for (const k of payloadKeys) {
    if (!allowedKeys.includes(k)) return { ok: false, reason: `PERMISSION_DENIED: ghost key ${k}` };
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
  if (typeof payload.fileSize !== "number" || payload.fileSize <= 0 || payload.fileSize > 1310720000) {
    return { ok: false, reason: "PERMISSION_DENIED: fileSize bounds" };
  }
  if (
    "itemCount" in payload &&
    (typeof payload.itemCount !== "number" || payload.itemCount < 1 || payload.itemCount > 25)
  ) {
    return { ok: false, reason: "PERMISSION_DENIED: itemCount bounds" };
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
    itemCount: 1,
    visibility: "public",
    version: 1,
    hostedUrl: "https://qrforge.app/file/550e8400-e29b-41d4-a716-446655440000",
    metadata: {
      firebaseProjectId: "qr-forge-35c5c",
      firestoreDatabaseId: "ai-studio-qrmagicbox-31865e4c-a5e2-480a-874c-5132c2374df4",
      sha256: "abc123",
      source: "qr-forge",
    },
    createdAt: "2026-11-30T00:00:00Z",
    updatedAt: "2026-11-30T00:00:00Z",
  };

  it("accepts a valid HostedFile payload for a verified owner", () => {
    expect(validateHostedFilePayload(validPayload.id, validPayload, "user_abc123", true).ok).toBe(
      true,
    );
    expect(
      validateHostedFilePayload(
        validPayload.id,
        { ...validPayload, itemCount: 3, fileSize: 1024 * 1024 * 60 },
        "user_abc123",
        true,
      ).ok,
    ).toBe(true);
  });

  it("rejects identity spoofing, unverified email, ghost fields, bad IDs, oversized titles, and bad MIME types", () => {
    expect(validateHostedFilePayload(validPayload.id, { ...validPayload, userId: "attacker" }, "user_abc123", true).ok).toBe(false);
    expect(validateHostedFilePayload(validPayload.id, validPayload, "user_abc123", false).ok).toBe(false);
    expect(validateHostedFilePayload(validPayload.id, { ...validPayload, isAdmin: true }, "user_abc123", true).ok).toBe(false);
    expect(validateHostedFilePayload("bad.id$123", validPayload, "user_abc123", true).ok).toBe(false);
    expect(validateHostedFilePayload(validPayload.id, { ...validPayload, title: "x".repeat(500) }, "user_abc123", true).ok).toBe(false);
    expect(validateHostedFilePayload(validPayload.id, { ...validPayload, mimeType: "application/x-msdownload" }, "user_abc123", true).ok).toBe(false);
    expect(validateHostedFilePayload(validPayload.id, { ...validPayload, itemCount: 99 }, "user_abc123", true).ok).toBe(false);
  });

  it("enforces HostedFileStats view counter invariants", () => {
    const statsAllowed = new Set(Object.keys(blueprint.entities.HostedFileStats.properties));
    const statsRequired = blueprint.entities.HostedFileStats.required;

    const validateStats = (
      docId: string,
      payload: Record<string, unknown>,
      prevViewCount?: number,
    ): boolean => {
      if (!VALID_ID_RE.test(docId)) return false;
      for (const k of statsRequired) {
        if (!(k in payload)) return false;
      }
      for (const k of Object.keys(payload)) {
        if (!statsAllowed.has(k)) return false;
      }
      if (payload.fileId !== docId) return false;
      if (typeof payload.ownerId !== "string" || !VALID_ID_RE.test(payload.ownerId)) return false;
      if (
        typeof payload.viewCount !== "number" ||
        !Number.isInteger(payload.viewCount) ||
        payload.viewCount < 1 ||
        payload.viewCount > 100000000
      ) {
        return false;
      }
      if (prevViewCount !== undefined && payload.viewCount !== prevViewCount + 1) return false;
      return true;
    };

    const validStats = {
      fileId: validPayload.id,
      ownerId: validPayload.userId,
      viewCount: 1,
      updatedAt: "2026-11-30T00:00:00Z",
    };

    expect(validateStats(validPayload.id, validStats)).toBe(true);
    expect(validateStats(validPayload.id, { ...validStats, viewCount: 2 }, 1)).toBe(true);
    expect(validateStats(validPayload.id, { ...validStats, viewCount: 99 }, 1)).toBe(false);
    expect(validateStats(validPayload.id, { ...validStats, viewCount: 0 })).toBe(false);
    expect(validateStats(validPayload.id, { ...validStats, extraField: true })).toBe(false);
    expect(validateStats("other-id", validStats)).toBe(false);
  });
});
