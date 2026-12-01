import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { HostedFileRow, UserRow } from "../db/schema.ts";
import type {
  CreateFileAttachmentInput,
  CreateFileInput,
  FileEventType,
  FileFilter,
  FileSort,
  FileVisibility,
  HostedFileAttachmentRecord,
  HostedFileWithItems,
} from "../db/files.ts";
import { isValidUuid } from "../lib/fileValidation.ts";

export const MAX_ITEMS_PER_HOST = 25;

interface StoredBlobMeta {
  fileId: string;
  blobFilename: string;
  sha256: string;
  updatedAt: string;
}

interface StoredFileItem {
  itemId: string;
  originalFilename: string;
  storagePath: string;
  mimeType: string;
  fileExtension: string;
  fileSize: number;
  sha256: string;
  blobFilename: string;
  order: number;
  createdAt: string;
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
  items?: StoredFileItem[];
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

function normalizeStoredItems(
  f: StoredFile,
  blobs: Record<string, StoredBlobMeta>,
): StoredFileItem[] {
  if (Array.isArray(f.items) && f.items.length > 0) {
    return [...f.items].sort((a, b) => a.order - b.order);
  }
  const legacyBlob = blobs[f.id];
  return [
    {
      itemId: f.id,
      originalFilename: f.originalFilename,
      storagePath: f.storagePath,
      mimeType: f.mimeType,
      fileExtension: f.fileExtension,
      fileSize: Number(f.fileSize),
      sha256: legacyBlob?.sha256 ?? "",
      blobFilename: legacyBlob?.blobFilename ?? `${f.id}-v${f.version}.bin`,
      order: 0,
      createdAt: f.createdAt,
    },
  ];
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

function toHostedFileRow(
  f: StoredFile,
  blobs: Record<string, StoredBlobMeta>,
): HostedFileWithItems {
  const items: HostedFileAttachmentRecord[] = normalizeStoredItems(f, blobs).map((item) => ({
    itemId: item.itemId,
    originalFilename: item.originalFilename,
    storagePath: item.storagePath,
    mimeType: item.mimeType,
    fileExtension: item.fileExtension,
    fileSize: Number(item.fileSize),
    sha256: item.sha256,
    order: item.order,
    createdAt: new Date(item.createdAt),
  }));

  const row: HostedFileRow = {
    id: f.id,
    userId: f.userId,
    title: f.title,
    description: f.description,
    originalFilename: f.originalFilename,
    storagePath: f.storagePath,
    mimeType: f.mimeType,
    fileExtension: f.fileExtension,
    fileSize: Number(f.fileSize),
    visibility: f.visibility,
    version: f.version,
    viewCount: f.viewCount,
    downloadCount: f.downloadCount,
    qrScanCount: f.qrScanCount,
    createdAt: new Date(f.createdAt),
    updatedAt: new Date(f.updatedAt),
  };

  return {
    ...row,
    items,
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

export async function createHostedFileLocal(
  input: CreateFileInput,
): Promise<HostedFileWithItems> {
  return withLock(async () => {
    const store = await readStore();
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    const attachments: CreateFileAttachmentInput[] =
      input.attachments && input.attachments.length > 0
        ? input.attachments
        : [
            {
              originalFilename: input.originalFilename,
              mimeType: input.mimeType,
              fileExtension: input.fileExtension,
              fileSize: input.fileSize,
              buffer: input.buffer,
              sha256: input.sha256,
            },
          ];

    if (attachments.length > MAX_ITEMS_PER_HOST) {
      throw new Error(`Maximum ${MAX_ITEMS_PER_HOST} files allowed per File Host.`);
    }

    await ensureDirs();

    const storedItems: StoredFileItem[] = [];
    for (let i = 0; i < attachments.length; i++) {
      const att = attachments[i];
      const itemId = crypto.randomUUID();
      const blobFilename = `${id}-${itemId}-v1.bin`;
      const blobPath = resolveBlobPath(blobFilename);
      const tmpBlobPath = `${blobPath}.${crypto.randomUUID()}.tmp`;
      await fsp.writeFile(tmpBlobPath, att.buffer);
      await fsp.rename(tmpBlobPath, blobPath);

      storedItems.push({
        itemId,
        originalFilename: att.originalFilename,
        storagePath: `hosted/${input.userId}/${id}/${itemId}/v1-${att.originalFilename}`,
        mimeType: att.mimeType,
        fileExtension: att.fileExtension,
        fileSize: att.fileSize,
        sha256: att.sha256,
        blobFilename,
        order: i,
        createdAt: now,
      });
    }

    const primary = storedItems[0];
    const totalSize = storedItems.reduce((sum, item) => sum + Number(item.fileSize), 0);

    const file: StoredFile = {
      id,
      userId: input.userId,
      title: input.title,
      description: input.description,
      originalFilename: primary.originalFilename,
      storagePath: primary.storagePath,
      mimeType: primary.mimeType,
      fileExtension: primary.fileExtension,
      fileSize: totalSize,
      visibility: input.visibility,
      version: 1,
      viewCount: 0,
      downloadCount: 0,
      qrScanCount: 0,
      items: storedItems,
      createdAt: now,
      updatedAt: now,
    };

    store.files[id] = file;
    store.blobs[id] = {
      fileId: id,
      blobFilename: primary.blobFilename,
      sha256: primary.sha256,
      updatedAt: now,
    };
    await writeStoreAtomic(store);
    return toHostedFileRow(file, store.blobs);
  });
}

export async function addItemsToHostedFileLocal(params: {
  id: string;
  userId: string;
  attachments: CreateFileAttachmentInput[];
}): Promise<HostedFileWithItems | null> {
  if (!isValidUuid(params.id)) return null;
  return withLock(async () => {
    const store = await readStore();
    const existing = store.files[params.id];
    if (!existing || existing.userId !== params.userId) return null;

    const currentItems = normalizeStoredItems(existing, store.blobs);
    if (currentItems.length + params.attachments.length > MAX_ITEMS_PER_HOST) {
      throw new Error(`A single File Host supports up to ${MAX_ITEMS_PER_HOST} files.`);
    }

    const nextVersion = existing.version + 1;
    const now = new Date().toISOString();
    await ensureDirs();

    const appended: StoredFileItem[] = [];
    for (let i = 0; i < params.attachments.length; i++) {
      const att = params.attachments[i];
      const itemId = crypto.randomUUID();
      const blobFilename = `${params.id}-${itemId}-v${nextVersion}.bin`;
      const blobPath = resolveBlobPath(blobFilename);
      const tmpBlobPath = `${blobPath}.${crypto.randomUUID()}.tmp`;
      await fsp.writeFile(tmpBlobPath, att.buffer);
      await fsp.rename(tmpBlobPath, blobPath);

      appended.push({
        itemId,
        originalFilename: att.originalFilename,
        storagePath: `hosted/${params.userId}/${params.id}/${itemId}/v${nextVersion}-${att.originalFilename}`,
        mimeType: att.mimeType,
        fileExtension: att.fileExtension,
        fileSize: att.fileSize,
        sha256: att.sha256,
        blobFilename,
        order: currentItems.length + i,
        createdAt: now,
      });
    }

    const nextItems = [...currentItems, ...appended];
    const primary = nextItems[0];

    existing.items = nextItems;
    existing.originalFilename = primary.originalFilename;
    existing.storagePath = primary.storagePath;
    existing.mimeType = primary.mimeType;
    existing.fileExtension = primary.fileExtension;
    existing.fileSize = nextItems.reduce((sum, item) => sum + Number(item.fileSize), 0);
    existing.version = nextVersion;
    existing.updatedAt = now;

    store.blobs[params.id] = {
      fileId: params.id,
      blobFilename: primary.blobFilename,
      sha256: primary.sha256,
      updatedAt: now,
    };

    await writeStoreAtomic(store);
    return toHostedFileRow(existing, store.blobs);
  });
}

export async function removeItemFromHostedFileLocal(params: {
  id: string;
  itemId: string;
  userId: string;
}): Promise<HostedFileWithItems | null> {
  if (!isValidUuid(params.id) || !isValidUuid(params.itemId)) return null;
  return withLock(async () => {
    const store = await readStore();
    const existing = store.files[params.id];
    if (!existing || existing.userId !== params.userId) return null;

    const currentItems = normalizeStoredItems(existing, store.blobs);
    const target = currentItems.find((item) => item.itemId === params.itemId);
    if (!target) return null;
    if (currentItems.length <= 1) {
      throw new Error("Cannot remove the last remaining file. Delete the host instead.");
    }

    const remaining = currentItems
      .filter((item) => item.itemId !== params.itemId)
      .map((item, idx) => ({ ...item, order: idx }));

    const primary = remaining[0];
    const nextVersion = existing.version + 1;
    const now = new Date().toISOString();

    existing.items = remaining;
    existing.originalFilename = primary.originalFilename;
    existing.storagePath = primary.storagePath;
    existing.mimeType = primary.mimeType;
    existing.fileExtension = primary.fileExtension;
    existing.fileSize = remaining.reduce((sum, item) => sum + Number(item.fileSize), 0);
    existing.version = nextVersion;
    existing.updatedAt = now;

    store.blobs[params.id] = {
      fileId: params.id,
      blobFilename: primary.blobFilename,
      sha256: primary.sha256,
      updatedAt: now,
    };

    await writeStoreAtomic(store);

    if (target.blobFilename && target.blobFilename !== primary.blobFilename) {
      await fsp.unlink(resolveBlobPath(target.blobFilename)).catch(() => {});
    }

    return toHostedFileRow(existing, store.blobs);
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
    matched = matched.filter((f) => {
      const items = normalizeStoredItems(f, store.blobs);
      return (
        f.title.toLowerCase().includes(search) ||
        f.originalFilename.toLowerCase().includes(search) ||
        items.some((item) => item.originalFilename.toLowerCase().includes(search))
      );
    });
  }

  switch (params.filter) {
    case "images":
      matched = matched.filter((f) =>
        normalizeStoredItems(f, store.blobs).some((item) =>
          item.mimeType.toLowerCase().startsWith("image/"),
        ),
      );
      break;
    case "pdfs":
      matched = matched.filter((f) =>
        normalizeStoredItems(f, store.blobs).some((item) => item.mimeType === "application/pdf"),
      );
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
  const paged = matched
    .slice(offset, offset + pageSize)
    .map((f) => toHostedFileRow(f, store.blobs));

  return {
    items: paged,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function getHostedFileByIdLocal(id: string): Promise<HostedFileWithItems | null> {
  if (!isValidUuid(id)) return null;
  const store = await readStore();
  const found = store.files[id];
  return found ? toHostedFileRow(found, store.blobs) : null;
}

export async function getHostedFileBlobLocal(id: string, itemId?: string) {
  if (!isValidUuid(id)) return null;
  const store = await readStore();
  const file = store.files[id];
  if (!file) return null;

  const items = normalizeStoredItems(file, store.blobs);
  const selected = itemId
    ? items.find((item) => item.itemId === itemId)
    : items[0];

  if (!selected) return null;

  const blobPath = resolveBlobPath(selected.blobFilename);
  if (!fs.existsSync(blobPath)) return null;
  const content = await fsp.readFile(blobPath);
  return {
    fileId: id,
    itemId: selected.itemId,
    content,
    sha256: selected.sha256,
    mimeType: selected.mimeType,
    originalFilename: selected.originalFilename,
    updatedAt: new Date(file.updatedAt),
  };
}

export async function updateHostedFileMetadataLocal(
  id: string,
  userId: string,
  updates: { title?: string; description?: string; visibility?: FileVisibility },
): Promise<HostedFileWithItems | null> {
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
    return toHostedFileRow(existing, store.blobs);
  });
}

export async function replaceHostedFileContentLocal(params: {
  id: string;
  userId: string;
  itemId?: string;
  originalFilename: string;
  mimeType: string;
  fileExtension: string;
  fileSize: number;
  buffer: Buffer;
  sha256: string;
}): Promise<HostedFileWithItems | null> {
  if (!isValidUuid(params.id)) return null;
  return withLock(async () => {
    const store = await readStore();
    const existing = store.files[params.id];
    if (!existing || existing.userId !== params.userId) return null;

    const currentItems = normalizeStoredItems(existing, store.blobs);
    const targetIndex = params.itemId
      ? currentItems.findIndex((item) => item.itemId === params.itemId)
      : 0;
    if (targetIndex < 0) return null;

    const targetItem = currentItems[targetIndex];
    const nextVersion = existing.version + 1;
    const nextStoragePath = `hosted/${params.userId}/${params.id}/${targetItem.itemId}/v${nextVersion}-${params.originalFilename}`;
    const nextBlobFilename = `${params.id}-${targetItem.itemId}-v${nextVersion}.bin`;
    const nextBlobPath = resolveBlobPath(nextBlobFilename);
    const prevBlobFilename = targetItem.blobFilename;

    await ensureDirs();
    const tmpBlobPath = `${nextBlobPath}.${crypto.randomUUID()}.tmp`;
    await fsp.writeFile(tmpBlobPath, params.buffer);
    await fsp.rename(tmpBlobPath, nextBlobPath);

    const now = new Date().toISOString();
    currentItems[targetIndex] = {
      ...targetItem,
      originalFilename: params.originalFilename,
      storagePath: nextStoragePath,
      mimeType: params.mimeType,
      fileExtension: params.fileExtension,
      fileSize: params.fileSize,
      sha256: params.sha256,
      blobFilename: nextBlobFilename,
    };

    const primary = currentItems[0];
    existing.items = currentItems;
    existing.originalFilename = primary.originalFilename;
    existing.storagePath = primary.storagePath;
    existing.mimeType = primary.mimeType;
    existing.fileExtension = primary.fileExtension;
    existing.fileSize = currentItems.reduce((sum, item) => sum + Number(item.fileSize), 0);
    existing.version = nextVersion;
    existing.updatedAt = now;

    store.blobs[params.id] = {
      fileId: params.id,
      blobFilename: primary.blobFilename,
      sha256: primary.sha256,
      updatedAt: now,
    };

    await writeStoreAtomic(store);

    if (prevBlobFilename && prevBlobFilename !== nextBlobFilename) {
      await fsp.unlink(resolveBlobPath(prevBlobFilename)).catch(() => {});
    }

    return toHostedFileRow(existing, store.blobs);
  });
}

export async function deleteHostedFileLocal(id: string, userId: string): Promise<boolean> {
  if (!isValidUuid(id)) return false;
  return withLock(async () => {
    const store = await readStore();
    const existing = store.files[id];
    if (!existing || existing.userId !== userId) return false;

    const blobFilenames = new Set<string>();
    const legacyBlob = store.blobs[id]?.blobFilename;
    if (legacyBlob) blobFilenames.add(legacyBlob);
    for (const item of existing.items ?? []) {
      if (item.blobFilename) blobFilenames.add(item.blobFilename);
    }

    delete store.files[id];
    delete store.blobs[id];
    store.events = store.events.filter((ev) => ev.fileId !== id);

    await writeStoreAtomic(store);

    for (const blobFilename of blobFilenames) {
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
    else if (ev.eventType === "qr_scan") entry.qrScanCount += 1;
  }

  return {
    summary,
    mostViewed,
    recentActivity,
    timeline: Array.from(dayMap.values()),
  };
}
