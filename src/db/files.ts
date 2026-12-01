import crypto from "node:crypto";
import { and, asc, desc, eq, gte, ilike, or, sql } from "drizzle-orm";
import { db, isDatabaseUnavailableError, isPostgresConfiguredAndReachable } from "./index.ts";
import { hostedFileBlobs, hostedFileEvents, hostedFiles, type HostedFileRow } from "./schema.ts";
import {
  addItemsToHostedFileLocal,
  createHostedFileLocal,
  deleteHostedFileLocal,
  getHostedFileBlobLocal,
  getHostedFileByIdLocal,
  getUserAnalyticsLocal,
  listUserHostedFilesLocal,
  recordFileEventLocal,
  removeItemFromHostedFileLocal,
  replaceHostedFileContentLocal,
  updateHostedFileMetadataLocal,
} from "../server/localFileStore.ts";

export type FileVisibility = "public" | "private";
export type FileFilter = "all" | "images" | "pdfs" | "recent" | "public" | "private";
export type FileSort = "newest" | "oldest" | "name" | "largest" | "smallest";
export type FileEventType = "view" | "download" | "qr_scan";

export interface CreateFileAttachmentInput {
  originalFilename: string;
  mimeType: string;
  fileExtension: string;
  fileSize: number;
  buffer: Buffer;
  sha256: string;
}

export interface CreateFileInput {
  userId: string;
  title: string;
  description: string;
  originalFilename: string;
  mimeType: string;
  fileExtension: string;
  fileSize: number;
  visibility: FileVisibility;
  buffer: Buffer;
  sha256: string;
  attachments?: CreateFileAttachmentInput[];
}

export interface HostedFileAttachmentRecord {
  itemId: string;
  originalFilename: string;
  storagePath: string;
  mimeType: string;
  fileExtension: string;
  fileSize: number;
  sha256: string;
  order: number;
  createdAt: Date;
}

export type HostedFileWithItems = HostedFileRow & {
  items?: HostedFileAttachmentRecord[];
};

function withSynthesizedItems(file: HostedFileRow): HostedFileWithItems {
  return {
    ...file,
    items: [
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
    ],
  };
}

export async function createHostedFile(input: CreateFileInput): Promise<HostedFileWithItems> {
  if (!isPostgresConfiguredAndReachable()) {
    return createHostedFileLocal(input);
  }
  const id = crypto.randomUUID();
  const storagePath = `hosted/${input.userId}/${id}/v1-${input.originalFilename}`;

  try {
    return await db.transaction(async (tx) => {
      const [file] = await tx
        .insert(hostedFiles)
        .values({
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
        })
        .returning();

      await tx.insert(hostedFileBlobs).values({
        fileId: id,
        content: input.buffer,
        sha256: input.sha256,
      });

      return withSynthesizedItems(file);
    });
  } catch (error) {
    if (isDatabaseUnavailableError(error)) {
      return createHostedFileLocal(input);
    }
    console.error("Failed to create hosted file:", error);
    throw new Error("Could not save hosted file. Please try again.", { cause: error });
  }
}

export async function addHostedFileItems(params: {
  id: string;
  userId: string;
  attachments: CreateFileAttachmentInput[];
}): Promise<HostedFileWithItems | null> {
  // Multi-item bundles are managed via localFileStore when Cloud SQL is unavailable.
  return addItemsToHostedFileLocal(params);
}

export async function removeHostedFileItem(params: {
  id: string;
  itemId: string;
  userId: string;
}): Promise<HostedFileWithItems | null> {
  return removeItemFromHostedFileLocal(params);
}

export async function listUserHostedFiles(params: {
  userId: string;
  search?: string;
  filter?: FileFilter;
  sort?: FileSort;
  page?: number;
  pageSize?: number;
}): Promise<{
  items: HostedFileWithItems[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}> {
  if (!isPostgresConfiguredAndReachable()) {
    return listUserHostedFilesLocal(params);
  }
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, params.pageSize ?? 12));
  const offset = (page - 1) * pageSize;

  const conditions = [eq(hostedFiles.userId, params.userId)];

  const search = params.search?.trim();
  if (search) {
    const pattern = `%${search}%`;
    const searchCond = or(
      ilike(hostedFiles.title, pattern),
      ilike(hostedFiles.originalFilename, pattern),
    );
    if (searchCond) conditions.push(searchCond);
  }

  switch (params.filter) {
    case "images":
      conditions.push(ilike(hostedFiles.mimeType, "image/%"));
      break;
    case "pdfs":
      conditions.push(eq(hostedFiles.mimeType, "application/pdf"));
      break;
    case "recent": {
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      conditions.push(gte(hostedFiles.createdAt, sevenDaysAgo));
      break;
    }
    case "public":
      conditions.push(eq(hostedFiles.visibility, "public"));
      break;
    case "private":
      conditions.push(eq(hostedFiles.visibility, "private"));
      break;
    default:
      break;
  }

  const whereClause = and(...conditions);

  let orderByClause = desc(hostedFiles.createdAt);
  switch (params.sort) {
    case "oldest":
      orderByClause = asc(hostedFiles.createdAt);
      break;
    case "name":
      orderByClause = asc(hostedFiles.title);
      break;
    case "largest":
      orderByClause = desc(hostedFiles.fileSize);
      break;
    case "smallest":
      orderByClause = asc(hostedFiles.fileSize);
      break;
    default:
      orderByClause = desc(hostedFiles.createdAt);
      break;
  }

  try {
    const [items, countRows] = await Promise.all([
      db
        .select()
        .from(hostedFiles)
        .where(whereClause)
        .orderBy(orderByClause)
        .limit(pageSize)
        .offset(offset),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(hostedFiles)
        .where(whereClause),
    ]);

    const total = countRows[0]?.count ?? 0;
    return {
      items: items.map(withSynthesizedItems),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  } catch (error) {
    if (isDatabaseUnavailableError(error)) {
      return listUserHostedFilesLocal(params);
    }
    console.error("Failed to list hosted files:", error);
    throw new Error("Could not load hosted files. Please try again.", { cause: error });
  }
}

export async function getHostedFileById(id: string): Promise<HostedFileWithItems | null> {
  if (!isPostgresConfiguredAndReachable()) {
    return getHostedFileByIdLocal(id);
  }
  try {
    const rows = await db
      .select()
      .from(hostedFiles)
      .where(eq(hostedFiles.id, id))
      .limit(1);
    return rows[0] ? withSynthesizedItems(rows[0]) : null;
  } catch (error) {
    if (isDatabaseUnavailableError(error)) {
      return getHostedFileByIdLocal(id);
    }
    console.error("Failed to fetch hosted file metadata:", error);
    throw new Error("Could not retrieve file details.", { cause: error });
  }
}

export async function getHostedFileBlob(id: string, itemId?: string) {
  if (!isPostgresConfiguredAndReachable()) {
    return getHostedFileBlobLocal(id, itemId);
  }
  try {
    const rows = await db
      .select()
      .from(hostedFileBlobs)
      .where(eq(hostedFileBlobs.fileId, id))
      .limit(1);
    if (!rows[0]) return null;
    return {
      ...rows[0],
      itemId: id,
      mimeType: undefined as string | undefined,
      originalFilename: undefined as string | undefined,
    };
  } catch (error) {
    if (isDatabaseUnavailableError(error)) {
      return getHostedFileBlobLocal(id, itemId);
    }
    console.error("Failed to fetch hosted file content:", error);
    throw new Error("Could not retrieve file content.", { cause: error });
  }
}

export async function updateHostedFileMetadata(
  id: string,
  userId: string,
  updates: { title?: string; description?: string; visibility?: FileVisibility },
): Promise<HostedFileWithItems | null> {
  if (!isPostgresConfiguredAndReachable()) {
    return updateHostedFileMetadataLocal(id, userId, updates);
  }
  try {
    const rows = await db
      .update(hostedFiles)
      .set({
        ...(updates.title !== undefined ? { title: updates.title } : {}),
        ...(updates.description !== undefined ? { description: updates.description } : {}),
        ...(updates.visibility !== undefined ? { visibility: updates.visibility } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(hostedFiles.id, id), eq(hostedFiles.userId, userId)))
      .returning();
    return rows[0] ? withSynthesizedItems(rows[0]) : null;
  } catch (error) {
    if (isDatabaseUnavailableError(error)) {
      return updateHostedFileMetadataLocal(id, userId, updates);
    }
    console.error("Failed to update hosted file metadata:", error);
    throw new Error("Could not update file details.", { cause: error });
  }
}

export async function replaceHostedFileContent(params: {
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
  if (!isPostgresConfiguredAndReachable()) {
    return replaceHostedFileContentLocal(params);
  }
  try {
    return await db.transaction(async (tx) => {
      const existingRows = await tx
        .select()
        .from(hostedFiles)
        .where(and(eq(hostedFiles.id, params.id), eq(hostedFiles.userId, params.userId)))
        .limit(1);

      const existing = existingRows[0];
      if (!existing) return null;

      const nextVersion = existing.version + 1;
      const nextStoragePath = `hosted/${params.userId}/${params.id}/v${nextVersion}-${params.originalFilename}`;
      const now = new Date();

      const [updated] = await tx
        .update(hostedFiles)
        .set({
          originalFilename: params.originalFilename,
          storagePath: nextStoragePath,
          mimeType: params.mimeType,
          fileExtension: params.fileExtension,
          fileSize: params.fileSize,
          version: nextVersion,
          updatedAt: now,
        })
        .where(and(eq(hostedFiles.id, params.id), eq(hostedFiles.userId, params.userId)))
        .returning();

      await tx
        .update(hostedFileBlobs)
        .set({
          content: params.buffer,
          sha256: params.sha256,
          updatedAt: now,
        })
        .where(eq(hostedFileBlobs.fileId, params.id));

      return withSynthesizedItems(updated);
    });
  } catch (error) {
    if (isDatabaseUnavailableError(error)) {
      return replaceHostedFileContentLocal(params);
    }
    console.error("Failed to replace hosted file:", error);
    throw new Error("Could not replace hosted file. Please try again.", { cause: error });
  }
}

export async function deleteHostedFile(id: string, userId: string) {
  if (!isPostgresConfiguredAndReachable()) {
    return deleteHostedFileLocal(id, userId);
  }
  try {
    const rows = await db
      .delete(hostedFiles)
      .where(and(eq(hostedFiles.id, id), eq(hostedFiles.userId, userId)))
      .returning({ id: hostedFiles.id });
    return rows.length > 0;
  } catch (error) {
    if (isDatabaseUnavailableError(error)) {
      return deleteHostedFileLocal(id, userId);
    }
    console.error("Failed to delete hosted file:", error);
    throw new Error("Could not delete hosted file.", { cause: error });
  }
}

export async function recordFileEvent(params: {
  fileId: string;
  eventType: FileEventType;
  referrer?: string | null;
  userAgent?: string | null;
}) {
  if (!isPostgresConfiguredAndReachable()) {
    return recordFileEventLocal(params);
  }
  try {
    await db.transaction(async (tx) => {
      await tx.insert(hostedFileEvents).values({
        fileId: params.fileId,
        eventType: params.eventType,
        referrer: params.referrer ? params.referrer.slice(0, 500) : null,
        userAgent: params.userAgent ? params.userAgent.slice(0, 300) : null,
      });

      if (params.eventType === "view") {
        await tx
          .update(hostedFiles)
          .set({ viewCount: sql`${hostedFiles.viewCount} + 1` })
          .where(eq(hostedFiles.id, params.fileId));
      } else if (params.eventType === "download") {
        await tx
          .update(hostedFiles)
          .set({ downloadCount: sql`${hostedFiles.downloadCount} + 1` })
          .where(eq(hostedFiles.id, params.fileId));
      } else if (params.eventType === "qr_scan") {
        await tx
          .update(hostedFiles)
          .set({ qrScanCount: sql`${hostedFiles.qrScanCount} + 1` })
          .where(eq(hostedFiles.id, params.fileId));
      }
    });
  } catch (error) {
    if (isDatabaseUnavailableError(error)) {
      return recordFileEventLocal(params);
    }
    console.error("Failed to record file event:", error);
  }
}

export async function getUserAnalytics(userId: string) {
  if (!isPostgresConfiguredAndReachable()) {
    return getUserAnalyticsLocal(userId);
  }
  try {
    const [totalsRow] = await db
      .select({
        totalFiles: sql<number>`count(*)::int`,
        totalViews: sql<number>`coalesce(sum(${hostedFiles.viewCount}), 0)::int`,
        totalDownloads: sql<number>`coalesce(sum(${hostedFiles.downloadCount}), 0)::int`,
        totalQrScans: sql<number>`coalesce(sum(${hostedFiles.qrScanCount}), 0)::int`,
        totalStorageBytes: sql<number>`coalesce(sum(${hostedFiles.fileSize}), 0)::bigint`,
      })
      .from(hostedFiles)
      .where(eq(hostedFiles.userId, userId));

    const mostViewed = await db
      .select({
        id: hostedFiles.id,
        title: hostedFiles.title,
        originalFilename: hostedFiles.originalFilename,
        mimeType: hostedFiles.mimeType,
        visibility: hostedFiles.visibility,
        viewCount: hostedFiles.viewCount,
        downloadCount: hostedFiles.downloadCount,
        qrScanCount: hostedFiles.qrScanCount,
      })
      .from(hostedFiles)
      .where(eq(hostedFiles.userId, userId))
      .orderBy(desc(hostedFiles.viewCount), desc(hostedFiles.downloadCount))
      .limit(5);

    const recentActivity = await db
      .select({
        id: hostedFileEvents.id,
        fileId: hostedFileEvents.fileId,
        eventType: hostedFileEvents.eventType,
        createdAt: hostedFileEvents.createdAt,
        fileTitle: hostedFiles.title,
        originalFilename: hostedFiles.originalFilename,
      })
      .from(hostedFileEvents)
      .innerJoin(hostedFiles, eq(hostedFileEvents.fileId, hostedFiles.id))
      .where(eq(hostedFiles.userId, userId))
      .orderBy(desc(hostedFileEvents.createdAt))
      .limit(15);

    const fourteenDaysAgo = new Date(Date.now() - 13 * 24 * 60 * 60 * 1000);
    fourteenDaysAgo.setUTCHours(0, 0, 0, 0);

    const eventRows = await db
      .select({
        day: sql<string>`to_char(${hostedFileEvents.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`,
        eventType: hostedFileEvents.eventType,
        count: sql<number>`count(*)::int`,
      })
      .from(hostedFileEvents)
      .innerJoin(hostedFiles, eq(hostedFileEvents.fileId, hostedFiles.id))
      .where(and(eq(hostedFiles.userId, userId), gte(hostedFileEvents.createdAt, fourteenDaysAgo)))
      .groupBy(
        sql`to_char(${hostedFileEvents.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`,
        hostedFileEvents.eventType,
      );

    const dayMap = new Map<string, { date: string; views: number; downloads: number; qrScans: number }>();
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
      const key = d.toISOString().slice(0, 10);
      dayMap.set(key, { date: key, views: 0, downloads: 0, qrScans: 0 });
    }
    for (const row of eventRows) {
      const entry = dayMap.get(row.day);
      if (!entry) continue;
      if (row.eventType === "view") entry.views += row.count;
      else if (row.eventType === "download") entry.downloads += row.count;
      else if (row.eventType === "qr_scan") entry.qrScans += row.count;
    }

    return {
      summary: {
        totalFiles: totalsRow?.totalFiles ?? 0,
        totalViews: totalsRow?.totalViews ?? 0,
        totalDownloads: totalsRow?.totalDownloads ?? 0,
        totalQrScans: totalsRow?.totalQrScans ?? 0,
        totalStorageBytes: Number(totalsRow?.totalStorageBytes ?? 0),
      },
      mostViewed,
      recentActivity,
      timeline: Array.from(dayMap.values()),
    };
  } catch (error) {
    if (isDatabaseUnavailableError(error)) {
      return getUserAnalyticsLocal(userId);
    }
    console.error("Failed to fetch user analytics:", error);
    throw new Error("Could not load file analytics.", { cause: error });
  }
}
