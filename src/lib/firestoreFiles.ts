import {
  deleteDoc,
  doc,
  getDocFromServer,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import firebaseConfig from "../../firebase-applet-config.json";
import { auth, firestoreDb } from "@/lib/firebase";
import type { HostedFileItem } from "@/types/hostedFiles";

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function buildMetadata(file: HostedFileItem) {
  return {
    firebaseProjectId: String(firebaseConfig.projectId).slice(0, 128),
    firestoreDatabaseId: String(firebaseConfig.firestoreDatabaseId).slice(0, 128),
    sha256: `v${file.version}-${file.id}`.slice(0, 128),
    source: "qr-forge",
  };
}

export async function syncHostedFileToFirestore(file: HostedFileItem): Promise<void> {
  const path = `hosted_files/${file.id}`;
  const safeTitle = (file.title.trim() || file.originalFilename || "Untitled").slice(0, 120);
  try {
    await setDoc(doc(firestoreDb, "hosted_files", file.id), {
      id: file.id,
      userId: file.userId,
      title: safeTitle,
      description: (file.description || "").slice(0, 1000),
      originalFilename: file.originalFilename.slice(0, 255),
      storagePath: file.storagePath.slice(0, 500),
      mimeType: file.mimeType,
      fileExtension: file.fileExtension,
      fileSize: Math.max(1, Math.min(1310720000, Math.trunc(file.fileSize))),
      itemCount: Math.max(1, Math.min(25, Math.trunc(file.itemCount || file.items?.length || 1))),
      visibility: file.visibility,
      version: Math.max(1, Math.trunc(file.version)),
      hostedUrl: file.hostedUrl.slice(0, 500),
      metadata: buildMetadata(file),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateHostedFileInFirestore(file: HostedFileItem): Promise<void> {
  const path = `hosted_files/${file.id}`;
  const safeTitle = (file.title.trim() || file.originalFilename || "Untitled").slice(0, 120);
  try {
    await updateDoc(doc(firestoreDb, "hosted_files", file.id), {
      title: safeTitle,
      description: (file.description || "").slice(0, 1000),
      visibility: file.visibility,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if ((error as { code?: string })?.code === "not-found") {
      await syncHostedFileToFirestore(file);
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function replaceHostedFileInFirestore(file: HostedFileItem): Promise<void> {
  const path = `hosted_files/${file.id}`;
  try {
    await updateDoc(doc(firestoreDb, "hosted_files", file.id), {
      originalFilename: file.originalFilename.slice(0, 255),
      storagePath: file.storagePath.slice(0, 500),
      mimeType: file.mimeType,
      fileExtension: file.fileExtension,
      fileSize: Math.max(1, Math.min(1310720000, Math.trunc(file.fileSize))),
      itemCount: Math.max(1, Math.min(25, Math.trunc(file.itemCount || file.items?.length || 1))),
      version: Math.max(1, Math.trunc(file.version)),
      metadata: buildMetadata(file),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if ((error as { code?: string })?.code === "not-found") {
      await syncHostedFileToFirestore(file);
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteHostedFileInFirestore(fileId: string): Promise<void> {
  const path = `hosted_files/${fileId}`;
  try {
    await deleteDoc(doc(firestoreDb, "hosted_file_stats", fileId)).catch(() => {});
    await deleteDoc(doc(firestoreDb, "hosted_files", fileId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function recordEventInFirestore(
  fileId: string,
  ownerId: string,
  eventType: "view" | "download" | "qr_scan",
): Promise<void> {
  const eventId =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const path = `hosted_file_events/${eventId}`;
  try {
    await setDoc(doc(firestoreDb, "hosted_file_events", eventId), {
      fileId,
      ownerId,
      eventType,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function ensureHostedFileInFirestore(file: HostedFileItem): Promise<boolean> {
  const fileRef = doc(firestoreDb, "hosted_files", file.id);
  try {
    const snap = await getDocFromServer(fileRef);
    if (snap.exists()) return true;
  } catch {
    // Missing legacy doc triggers permission-denied on resource.data check for non-owners.
  }

  if (auth.currentUser?.uid === file.userId && auth.currentUser?.emailVerified) {
    await syncHostedFileToFirestore(file);
    return true;
  }
  return false;
}

export async function incrementHostedFileViewCount(
  fileId: string,
  ownerId: string,
  baselineCount = 0,
): Promise<number | null> {
  const path = `hosted_file_stats/${fileId}`;
  const statsRef = doc(firestoreDb, "hosted_file_stats", fileId);
  try {
    const nextCount = await runTransaction(firestoreDb, async (transaction) => {
      const snap = await transaction.get(statsRef);
      if (!snap.exists()) {
        const initialCount = Math.max(1, Math.min(100000000, Math.trunc(baselineCount) + 1));
        transaction.set(statsRef, {
          fileId,
          ownerId,
          viewCount: initialCount,
          updatedAt: serverTimestamp(),
        });
        return initialCount;
      }
      const existingCount = Number(snap.data()?.viewCount ?? 0);
      const incremented = Math.max(1, Math.min(100000000, Math.trunc(existingCount) + 1));
      transaction.update(statsRef, {
        viewCount: incremented,
        updatedAt: serverTimestamp(),
      });
      return incremented;
    });
    return nextCount;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeToHostedFileViewCount(
  fileId: string,
  onCount: (count: number) => void,
): () => void {
  const path = `hosted_file_stats/${fileId}`;
  const statsRef = doc(firestoreDb, "hosted_file_stats", fileId);
  return onSnapshot(
    statsRef,
    (snap) => {
      if (snap.exists()) {
        const val = snap.data()?.viewCount;
        if (typeof val === "number" && Number.isFinite(val)) {
          onCount(val);
        }
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch {
        // Logged via handleFirestoreError; keep viewer functional.
      }
    },
  );
}
