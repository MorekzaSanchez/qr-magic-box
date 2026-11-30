import { eq } from "drizzle-orm";
import { db, isDatabaseUnavailableError, isPostgresConfiguredAndReachable } from "./index.ts";
import { users } from "./schema.ts";
import {
  getOrCreateUserLocal,
  getUserSettingsLocal,
  updateUserUploadLimitLocal,
} from "../server/localFileStore.ts";

export async function getOrCreateUser(uid: string, email: string, displayName?: string) {
  if (!isPostgresConfiguredAndReachable()) {
    return getOrCreateUserLocal(uid, email, displayName);
  }
  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: displayName ?? null,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          ...(displayName ? { displayName } : {}),
          updatedAt: new Date(),
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    if (isDatabaseUnavailableError(error)) {
      return getOrCreateUserLocal(uid, email, displayName);
    }
    console.error("Failed to upsert user:", error);
    throw new Error("Database query failed. Please try again later.", { cause: error });
  }
}

export async function getUserSettings(uid: string) {
  if (!isPostgresConfiguredAndReachable()) {
    return getUserSettingsLocal(uid);
  }
  try {
    const rows = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    return rows[0] ?? null;
  } catch (error) {
    if (isDatabaseUnavailableError(error)) {
      return getUserSettingsLocal(uid);
    }
    console.error("Failed to fetch user settings:", error);
    throw new Error("Database query failed. Please try again later.", { cause: error });
  }
}

export async function updateUserUploadLimit(uid: string, maxUploadSizeMb: number) {
  if (!isPostgresConfiguredAndReachable()) {
    return updateUserUploadLimitLocal(uid, maxUploadSizeMb);
  }
  try {
    const clamped = Math.max(1, Math.min(50, Math.round(maxUploadSizeMb)));
    const rows = await db
      .update(users)
      .set({ maxUploadSizeMb: clamped, updatedAt: new Date() })
      .where(eq(users.uid, uid))
      .returning();
    return rows[0] ?? null;
  } catch (error) {
    if (isDatabaseUnavailableError(error)) {
      return updateUserUploadLimitLocal(uid, maxUploadSizeMb);
    }
    console.error("Failed to update user upload limit:", error);
    throw new Error("Database query failed. Please try again later.", { cause: error });
  }
}
