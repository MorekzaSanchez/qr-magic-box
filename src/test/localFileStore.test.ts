import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { getOrCreateUser, getUserSettings, updateUserUploadLimit } from "../db/users";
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
} from "../db/files";

describe("Database fallback when Cloud SQL socket is unavailable", () => {
  it("upserts users, persists upload limits, hosts/replaces files, records events, and cleans up cleanly", async () => {
    const uid = `test-uid-${crypto.randomUUID()}`;
    const user = await getOrCreateUser(uid, "tester@qrforge.app", "Test User");
    expect(user.uid).toBe(uid);
    expect(user.maxUploadSizeMb).toBe(20);

    const updatedUser = await updateUserUploadLimit(uid, 35);
    expect(updatedUser?.maxUploadSizeMb).toBe(35);
    const settings = await getUserSettings(uid);
    expect(settings?.maxUploadSizeMb).toBe(35);

    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const sha1 = crypto.createHash("sha256").update(pngBytes).digest("hex");
    const created = await createHostedFile({
      userId: uid,
      title: "Sample Menu",
      description: "Initial design",
      originalFilename: "menu.png",
      mimeType: "image/png",
      fileExtension: "png",
      fileSize: pngBytes.length,
      visibility: "public",
      buffer: pngBytes,
      sha256: sha1,
    });

    expect(created.id).toBeTruthy();
    expect(created.version).toBe(1);
    expect(created.items?.length).toBe(1);

    const fetched = await getHostedFileById(created.id);
    expect(fetched?.title).toBe("Sample Menu");

    const blob = await getHostedFileBlob(created.id);
    expect(blob?.content.equals(pngBytes)).toBe(true);

    const list = await listUserHostedFiles({ userId: uid, search: "Menu" });
    expect(list.total).toBe(1);

    const edited = await updateHostedFileMetadata(created.id, uid, {
      title: "Updated Menu",
      visibility: "private",
    });
    expect(edited?.title).toBe("Updated Menu");
    expect(edited?.visibility).toBe("private");

    const v2Bytes = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    const sha2 = crypto.createHash("sha256").update(v2Bytes).digest("hex");
    const replaced = await replaceHostedFileContent({
      id: created.id,
      userId: uid,
      originalFilename: "menu-v2.pdf",
      mimeType: "application/pdf",
      fileExtension: "pdf",
      fileSize: v2Bytes.length,
      buffer: v2Bytes,
      sha256: sha2,
    });
    expect(replaced?.version).toBe(2);
    expect(replaced?.id).toBe(created.id);

    await recordFileEvent({ fileId: created.id, eventType: "view" });
    await recordFileEvent({ fileId: created.id, eventType: "download" });
    const analytics = await getUserAnalytics(uid);
    expect(analytics.summary.totalFiles).toBe(1);
    expect(analytics.summary.totalViews).toBe(1);
    expect(analytics.summary.totalDownloads).toBe(1);

    const deleted = await deleteHostedFile(created.id, uid);
    expect(deleted).toBe(true);
    expect(await getHostedFileById(created.id)).toBeNull();
  });

  it("supports creating multi-file hosts, adding items, streaming per itemId, and removing an item", async () => {
    const uid = `test-multi-${crypto.randomUUID()}`;
    await getOrCreateUser(uid, "multi@qrforge.app", "Multi Tester");

    const imgBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);
    const pdfBytes = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    const extraBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

    const shaImg = crypto.createHash("sha256").update(imgBytes).digest("hex");
    const shaPdf = crypto.createHash("sha256").update(pdfBytes).digest("hex");
    const shaExtra = crypto.createHash("sha256").update(extraBytes).digest("hex");

    const bundle = await createHostedFile({
      userId: uid,
      title: "Event Pack",
      description: "Flyer + Poster",
      originalFilename: "poster.png",
      mimeType: "image/png",
      fileExtension: "png",
      fileSize: imgBytes.length + pdfBytes.length,
      visibility: "public",
      buffer: imgBytes,
      sha256: shaImg,
      attachments: [
        {
          originalFilename: "poster.png",
          mimeType: "image/png",
          fileExtension: "png",
          fileSize: imgBytes.length,
          buffer: imgBytes,
          sha256: shaImg,
        },
        {
          originalFilename: "schedule.pdf",
          mimeType: "application/pdf",
          fileExtension: "pdf",
          fileSize: pdfBytes.length,
          buffer: pdfBytes,
          sha256: shaPdf,
        },
      ],
    });

    expect(bundle.items?.length).toBe(2);
    expect(bundle.fileSize).toBe(imgBytes.length + pdfBytes.length);

    const secondItem = bundle.items![1];
    const secondBlob = await getHostedFileBlob(bundle.id, secondItem.itemId);
    expect(secondBlob?.content.equals(pdfBytes)).toBe(true);
    expect(secondBlob?.mimeType).toBe("application/pdf");

    const added = await addHostedFileItems({
      id: bundle.id,
      userId: uid,
      attachments: [
        {
          originalFilename: "badge.jpg",
          mimeType: "image/jpeg",
          fileExtension: "jpg",
          fileSize: extraBytes.length,
          buffer: extraBytes,
          sha256: shaExtra,
        },
      ],
    });
    expect(added?.items?.length).toBe(3);
    expect(added?.version).toBe(2);
    expect(added?.fileSize).toBe(imgBytes.length + pdfBytes.length + extraBytes.length);

    const afterRemove = await removeHostedFileItem({
      id: bundle.id,
      itemId: secondItem.itemId,
      userId: uid,
    });
    expect(afterRemove?.items?.length).toBe(2);
    expect(afterRemove?.fileSize).toBe(imgBytes.length + extraBytes.length);

    expect(await deleteHostedFile(bundle.id, uid)).toBe(true);
  });
});
