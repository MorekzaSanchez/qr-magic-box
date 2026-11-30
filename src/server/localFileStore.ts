import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { HostedFileRow, UserRow } from "../db/schema.ts";
import type {
  CreateFileInput,
  FileEventType,
  FileFilter,
  FileSort,
  FileVisibility,
} from "../db/files.ts";
import { isValidUuid } from "../lib/fileValidation.ts";

interface StoredBlobMeta {
  fileId: string;
  blobFilename: string;
  sha256: string;
  updatedAt: string;
}

interface StoredEvent {
  id: string;
  fileId: string;
  eventType: FileEventType;
  referrer: string | null;
  userAgent: string | null;
  createdAt: string;
}

interface StoredUser {
  id: number;
  uid: string;
  email: string;
  displayName: string | null;
  maxUploadSizeMb: number;
  createdAt: string;
  updatedAt: string;
}

interface StoredFile {
  id: string;
  userId: string;
  title: string;
  description: string;
  originalFilename: string;
  storagePath: string;
  mimeType: string;
  fileExtension: string;
  fileSize: number;
  visibility: FileVisibility;
  version: number;
  viewCount: number;
  downloadCount: number;
  qrScanCount: number;
  createdAt: string;
  updatedAt: string;
}

interface StoreData {
  nextUserId: number;
  users: Record<string, StoredUser>;
  files: Record<string, StoredFile>;
  blobs: Record<string, StoredBlobMeta>;
  events: StoredEvent[];
}

const STORAGE_ROOT = path.resolve(process.cwd(), ".qrforge-storage");
const BLOBS_DIR = path.join(STORAGE_ROOT, "blobs");
const STORE_PATH = path.join(STORAGE_ROOT, "store.json");

let writeQueue: Promise<unknown> = Promise.resolve();

function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(fn, fn);
  writeQueue = next.catch(() => {});
  return next;
}

async function ensureDirs(): Promise<void> {
  await fsp.mkdir(BLOBS_DIR, { recursive: true });
}

function emptyStore(): StoreData {
  return {
    nextUserId: 1,
    users: {},
    files: {},
    blobs: {},
    events: [],
  };
}

async function readStore(): Promise<StoreData> {
  await ensureDirs();
  try {
    const raw = await fsp.readFile(STORE_PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<StoreData>;
    return {
      nextUserId: typeof parsed.nextUserId === "number" ? parsed.nextUserId : 1,
      users: parsed.users && typeof parsed.users === "object" ? parsed.users : {},
      files: parsed.files && typeof parsed.files === "object" ? parsed.files : {},
      blobs: parsed.blobs && typeof parsed.blobs === "object" ? parsed.blobs : {},
      events: Array.isArray(parsed.events) ? parsed.events : [],
    };
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      return emptyStore();
    }
    console.error("Failed to read local file store, reinitializing:", err);
    return emptyStore();
  }
}

async function writeStoreAtomic(data: StoreData): Promise<void> {
  await ensureDirs();
  const tmpPath = `${STORE_PATH}.${crypto.randomUUID()}.tmp`;
  await fsp.writeFile(tmpPath, JSON.stringify(data), "utf8");
  await fsp.rename(tmpPath, STORE_PATH);
}

function resolveBlobPath(blobFilename: string): string {
  const safeName = path.basename(blobFilename);
  const fullPath = path.resolve(BLOBS_DIR, safeName);
  if (!fullPath.startsWith(BLOBS_DIR + path.sep)) {
    throw new Error("Invalid storage path.");
  }
  return fullPath;
}

function toUserRow(u: StoredUser): UserRow {
  return {
    id: u.id,
    uid: u.uid,
    email: u.email,
    displayName: u.displayName,
    maxUploadSizeMb: u.maxUploadSizeMb,
    createdAt: new Date(u.createdAt),
    updatedAt: new Date(u.updatedAt),
  };
}

function toHostedFileRow(f: StoredFile): HostedFileRow {
  return {
    id: f.id,
    userId: f.userId,
    title: f.title,
    description: f.description,
    originalFilename: f.originalFilename,
    storagePath: f.storagePath,
    mimeType: f.mimeType,
    fileExtension: f.fileExtension,
    fileSize: f.fileSize,
    visibility: f.visibility,
    version: f.version,
    viewCount: f.viewCount,
    downloadCount: f.downloadCount,
    qrScanCount: f.qrScanCount,
    createdAt: new Date(f.createdAt),
    updatedAt: new Date(f.updatedAt),
  };
}

export async function getOrCreateUserLocal(
  uid: string,
  email: string,
  displayName?: string,
): Promise<UserRow> {
  return withLock(async () => {
    const store = await readStore();
    const now = new Date().toISOString();
    const existing = store.users[uid];

    if (existing) {
      existing.email = email;
      if (displayName) existing.displayName = displayName;
      existing.updatedAt = now;
      await writeStoreAtomic(store);
      return toUserRow(existing);
    }

    const created: StoredUser = {
      id: store.nextUserId++,
      uid,
      email,
      displayName: displayName ?? null,
      maxUploadSizeMb: 20,
      createdAt: now,
      updatedAt: now,
    };
    store.users[uid] = created;
    await writeStoreAtomic(store);
    return toUserRow(created);
  });
}

export async function getUserSettingsLocal(uid: string): Promise<UserRow | null> {
  const store = await readStore();
  const found = store.users[uid];
  return found ? toUserRow(found) : null;
}

export async function updateUserUploadLimitLocal(
  uid: string,
  maxUploadSizeMb: number,
): Promise<UserRow | null> {
  return withLock(async () => {
    const store = await readStore();
    const existing = store.users[uid];
    if (!existing) return null;
    const clamped = Math.max(1, Math.min(50, Math.round(maxUploadSizeMb)));
    existing.maxUploadSizeMb = clamped;
    existing.updatedAt = new Date().toISOString();
    await writeStoreAtomic(store);
    return toUserRow(existing);
  });
}

export async function createHostedFileLocal(input: CreateFileInput): Promise<HostedFileRow> {
  return withLock(async () => {
    const store = await readStore();
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const storagePath = `hosted/${input.userId}/${id}/v1-${input.originalFilename}`;
    const blobFilename = `${id}-v1.bin`;
    const blobPath = resolveBlobPath(blobFilename);

    await ensureDirs();
    const tmpBlobPath = `${blobPath}.${crypto.randomUUID()}.tmp`;
    await fsp.writeFile(tmpBlobPath, input.buffer);
    await fsp.rename(tmpBlobPath, blobPath);

    const file: StoredFile = {
      id,
      userId: input.userId,
      title: input.title,
      description: input.description,
      originalFilename: input.originalFilename,
      storagePath,
      mimeType: input.mimeType,
      fileExtension: input.fileExtension,
      fileSize: input.fileSize,
      visibility: input.visibility,
      version: 1,
      viewCount: 0,
      downloadCount: 0,
      qrScanCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    store.files[id] = file;
    store.blobs[id] = {
      fileId: id,
      blobFilename,
      sha256: input.sha256,
      updatedAt: now,
    };
    await writeStoreAtomic(store);
    return toHostedFileRow(file);
  });
}

export async function listUserHostedFilesLocal(params: {
  userId: string;
  search?: string;
  filter?: FileFilter;
  sort?: FileSort;
  page?: number;
  pageSize?: number;
}) {
  const store = await readStore();
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, params.pageSize ?? 12));
  const search = params.search?.trim().toLowerCase();
  const sevenDaysAgoMs = Date.now() - 7 * 24 * 60 * 60 * 1000;

  let matched = Object.values(store.files).filter((f) => f.userId === params.userId);

  if (search) {
    matched = matched.filter(
      (f) =>
        f.title.toLowerCase().includes(search) ||
        f.originalFilename.toLowerCase().includes(search),
    );
  }

  switch (params.filter) {
    case "images":
      matched = matched.filter((f) => f.mimeType.toLowerCase().startsWith("image/"));
      break;
    case "pdfs":
      matched = matched.filter((f) => f.mimeType === "application/pdf");
      break;
    case "recent":
      matched = matched.filter((f) => new Date(f.createdAt).getTime() >= sevenDaysAgoMs);
      break;
    case "public":
      matched = matched.filter((f) => f.visibility === "public");
      break;
    case "private":
      matched = matched.filter((f) => f.visibility === "private");
      break;
    default:
      break;
  }

  matched.sort((a, b) => {
    switch (params.sort) {
      case "oldest":
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      case "name":
        return a.title.localeCompare(b.title);
      case "largest":
        return b.fileSize - a.fileSize;
      case "smallest":
        return a.fileSize - b.fileSize;
      default:
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    }
  });

  const total = matched.length;
  const offset = (page - 1) * pageSize;
  const paged = matched.slice(offset, offset + pageSize).map(toHostedFileRow);

  return {
    items: paged,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function getHostedFileByIdLocal(id: string): Promise<HostedFileRow | null> {
  if (!isValidUuid(id)) return null;
  const store = await readStore();
  const found = store.files[id];
  return found ? toHostedFileRow(found) : null;
}

export async function getHostedFileBlobLocal(id: string) {
  if (!isValidUuid(id)) return null;
  const store = await readStore();
  const meta = store.blobs[id];
  if (!meta) return null;
  const blobPath = resolveBlobPath(meta.blobFilename);
  if (!fs.existsSync(blobPath)) return null;
  const content = await fsp.readFile(blobPath);
  return {
    fileId: id,
    content,
    sha256: meta.sha256,
    updatedAt: new Date(meta.updatedAt),
  };
}

export async function updateHostedFileMetadataLocal(
  id: string,
  userId: string,
  updates: { title?: string; description?: string; visibility?: FileVisibility },
): Promise<HostedFileRow | null> {
  if (!isValidUuid(id)) return null;
  return withLock(async () => {
    const store = await readStore();
    const existing = store.files[id];
    if (!existing || existing.userId !== userId) return null;

    if (updates.title !== undefined) existing.title = updates.title;
    if (updates.description !== undefined) existing.description = updates.description;
    if (updates.visibility !== undefined) existing.visibility = updates.visibility;
    existing.updatedAt = new Date().toISOString();

    await writeStoreAtomic(store);
    return toHostedFileRow(existing);
  });
}

export async function replaceHostedFileContentLocal(params: {
  id: string;
  userId: string;
  originalFilename: string;
  mimeType: string;
  fileExtension: string;
  fileSize: number;
  buffer: Buffer;
  sha256: string;
}): Promise<HostedFileRow | null> {
  if (!isValidUuid(params.id)) return null;
  return withLock(async () => {
    const store = await readStore();
    const existing = store.files[params.id];
    if (!existing || existing.userId !== params.userId) return null;

    const nextVersion = existing.version + 1;
    const nextStoragePath = `hosted/${params.userId}/${params.id}/v${nextVersion}-${params.originalFilename}`;
    const nextBlobFilename = `${params.id}-v${nextVersion}.bin`;
    const nextBlobPath = resolveBlobPath(nextBlobFilename);
    const prevBlobFilename = store.blobs[params.id]?.blobFilename;

    await ensureDirs();
    const tmpBlobPath = `${nextBlobPath}.${crypto.randomUUID()}.tmp`;
    await fsp.writeFile(tmpBlobPath, params.buffer);
    await fsp.rename(tmpBlobPath, nextBlobPath);

    const now = new Date().toISOString();
    existing.originalFilename = params.originalFilename;
    existing.storagePath = nextStoragePath;
    existing.mimeType = params.mimeType;
    existing.fileExtension = params.fileExtension;
    existing.fileSize = params.fileSize;
    existing.version = nextVersion;
    existing.updatedAt = now;

    store.blobs[params.id] = {
      fileId: params.id,
      blobFilename: nextBlobFilename,
      sha256: params.sha256,
      updatedAt: now,
    };

    await writeStoreAtomic(store);

    if (prevBlobFilename && prevBlobFilename !== nextBlobFilename) {
      await fsp.unlink(resolveBlobPath(prevBlobFilename)).catch(() => {});
    }

    return toHostedFileRow(existing);
  });
}

export async function deleteHostedFileLocal(id: string, userId: string): Promise<boolean> {
  if (!isValidUuid(id)) return false;
  return withLock(async () => {
    const store = await readStore();
    const existing = store.files[id];
    if (!existing || existing.userId !== userId) return false;

    const blobFilename = store.blobs[id]?.blobFilename;
    delete store.files[id];
    delete store.blobs[id];
    store.events = store.events.filter((ev) => ev.fileId !== id);

    await writeStoreAtomic(store);

    if (blobFilename) {
      await fsp.unlink(resolveBlobPath(blobFilename)).catch(() => {});
    }
    return true;
  });
}

export async function recordFileEventLocal(params: {
  fileId: string;
  eventType: FileEventType;
  referrer?: string | null;
  userAgent?: string | null;
}) {
  if (!isValidUuid(params.fileId)) return;
  return withLock(async () => {
    const store = await readStore();
    const file = store.files[params.fileId];
    if (!file) return;

    store.events.push({
      id: crypto.randomUUID(),
      fileId: params.fileId,
      eventType: params.eventType,
      referrer: params.referrer ? params.referrer.slice(0, 500) : null,
      userAgent: params.userAgent ? params.userAgent.slice(0, 300) : null,
      createdAt: new Date().toISOString(),
    });

    if (params.eventType === "view") file.viewCount += 1;
    else if (params.eventType === "download") file.downloadCount += 1;
    else if (params.eventType === "qr_scan") file.qrScanCount += 1;

    await writeStoreAtomic(store);
  });
}

export async function getUserAnalyticsLocal(userId: string) {
  const store = await readStore();
  const userFiles = Object.values(store.files).filter((f) => f.userId === userId);
  const fileMap = new Map(userFiles.map((f) => [f.id, f]));

  const summary = {
    totalFiles: userFiles.length,
    totalViews: userFiles.reduce((acc, f) => acc + f.viewCount, 0),
    totalDownloads: userFiles.reduce((acc, f) => acc + f.downloadCount, 0),
    totalQrScans: userFiles.reduce((acc, f) => acc + f.qrScanCount, 0),
    totalStorageBytes: userFiles.reduce((acc, f) => acc + Number(f.fileSize), 0),
  };

  const mostViewed = [...userFiles]
    .sort((a, b) => b.viewCount - a.viewCount || b.downloadCount - a.downloadCount)
    .slice(0, 5)
    .map((f) => ({
      id: f.id,
      title: f.title,
      originalFilename: f.originalFilename,
      mimeType: f.mimeType,
      visibility: f.visibility,
      viewCount: f.viewCount,
      downloadCount: f.downloadCount,
      qrScanCount: f.qrScanCount,
    }));

  const userEvents = store.events
    .filter((ev) => fileMap.has(ev.fileId))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const recentActivity = userEvents.slice(0, 15).map((ev) => {
    const f = fileMap.get(ev.fileId)!;
    return {
      id: ev.id,
      fileId: ev.fileId,
      eventType: ev.eventType,
      createdAt: new Date(ev.createdAt),
      fileTitle: f.title,
      originalFilename: f.originalFilename,
    };
  });

  const fourteenDaysAgo = new Date(Date.now() - 13 * 24 * 60 * 60 * 1000);
  fourteenDaysAgo.setUTCHours(0, 0, 0, 0);

  const dayMap = new Map<string, { date: string; views: number; downloads: number; qrScans: number }>();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
    const key = d.toISOString().slice(0, 10);
    dayMap.set(key, { date: key, views: 0, downloads: 0, qrScans: 0 });
  }

  for (const ev of userEvents) {
    const dt = new Date(ev.createdAt);
    if (dt < fourteenDaysAgo) continue;
    const key = dt.toISOString().slice(0, 10);
    const entry = dayMap.get(key);
    if (!entry) continue;
    if (ev.eventType === "view") entry.views += 1;
    else if (ev.eventType === "download") entry.downloads += 1;
    else if (ev.eventType === "qr_scan") entry.qrScans += 1;
  }

  return {
    summary,
    mostViewed,
    recentActivity,
    timeline: Array.from(dayMap.values()),
  };
}
