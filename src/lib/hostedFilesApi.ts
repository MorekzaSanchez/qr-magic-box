import JSZip from "jszip";
import type {
  AnalyticsResponse,
  FileFilter,
  FileSort,
  FileVisibility,
  HostedFileAttachment,
  HostedFileItem,
  HostedFilesResponse,
} from "@/types/hostedFiles";

async function parseJsonError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (body?.error) return String(body.error);
  } catch {
    // ignore
  }
  return `Request failed (${res.status})`;
}

export function getHostedContentUrl(
  fileId: string,
  version?: number,
  download = false,
  itemId?: string,
): string {
  const params = new URLSearchParams();
  if (itemId) params.set("itemId", itemId);
  if (version !== undefined) params.set("v", String(version));
  if (download) params.set("download", "1");
  const qs = params.toString();
  return `/api/public/files/${encodeURIComponent(fileId)}/content${qs ? `?${qs}` : ""}`;
}

export async function downloadHostedOriginal(
  file: HostedFileItem,
  token?: string | null,
  item?: HostedFileAttachment,
): Promise<void> {
  const targetItemId = item?.itemId;
  const targetFilename = item?.originalFilename || file.originalFilename;
  const url = getHostedContentUrl(file.id, file.version, true, targetItemId);

  if (file.visibility === "private" && token) {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error(await parseJsonError(res));
    }
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objUrl;
    a.download = targetFilename;
    a.click();
    URL.revokeObjectURL(objUrl);
    return;
  }

  const a = document.createElement("a");
  a.href = url;
  a.download = targetFilename;
  a.click();
}

export async function downloadHostedBundleZip(
  file: HostedFileItem,
  token?: string | null,
): Promise<void> {
  const items =
    file.items && file.items.length > 0
      ? file.items
      : [
          {
            itemId: file.id,
            originalFilename: file.originalFilename,
            storagePath: file.storagePath,
            mimeType: file.mimeType,
            fileExtension: file.fileExtension,
            fileSize: file.fileSize,
            sha256: "",
            order: 0,
            contentUrl: file.contentUrl,
            createdAt: file.createdAt,
          },
        ];

  const zip = new JSZip();
  const usedNames = new Map<string, number>();

  for (const item of items) {
    const url = getHostedContentUrl(file.id, file.version, false, item.itemId);
    const headers: Record<string, string> = {};
    if (file.visibility === "private" && token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const res = await fetch(url, { headers });
    if (!res.ok) {
      throw new Error(await parseJsonError(res));
    }
    const blob = await res.blob();
    let entryName = item.originalFilename;
    const count = usedNames.get(entryName) ?? 0;
    usedNames.set(entryName, count + 1);
    if (count > 0) {
      const dotIdx = entryName.lastIndexOf(".");
      entryName =
        dotIdx > 0
          ? `${entryName.slice(0, dotIdx)}_${count + 1}${entryName.slice(dotIdx)}`
          : `${entryName}_${count + 1}`;
    }
    zip.file(entryName, blob);
  }

  const zipBlob = await zip.generateAsync({ type: "blob" });
  const objUrl = URL.createObjectURL(zipBlob);
  const safeTitle =
    file.title
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 50) || "hosted-files";
  const a = document.createElement("a");
  a.href = objUrl;
  a.download = `${safeTitle}.zip`;
  a.click();
  URL.revokeObjectURL(objUrl);
}

export function uploadDesignWithProgress(params: {
  file?: File;
  files?: File[];
  title: string;
  description: string;
  visibility: FileVisibility;
  token: string;
  onProgress: (percent: number) => void;
  signal: AbortSignal;
}): Promise<HostedFileItem> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    const fileList =
      params.files && params.files.length > 0
        ? params.files
        : params.file
        ? [params.file]
        : [];
    for (const f of fileList) {
      form.append("files", f);
    }
    form.append("title", params.title);
    form.append("description", params.description);
    form.append("visibility", params.visibility);

    const onAbort = () => {
      xhr.abort();
      reject(new DOMException("Upload cancelled", "AbortError"));
    };

    if (params.signal.aborted) {
      onAbort();
      return;
    }
    params.signal.addEventListener("abort", onAbort, { once: true });

    xhr.upload.addEventListener("progress", (e) => {
      if (e.lengthComputable && e.total > 0) {
        params.onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)));
      }
    });

    xhr.addEventListener("load", () => {
      params.signal.removeEventListener("abort", onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const data = JSON.parse(xhr.responseText);
          params.onProgress(100);
          resolve(data.file as HostedFileItem);
        } catch {
          reject(new Error("Invalid server response."));
        }
      } else {
        try {
          const data = JSON.parse(xhr.responseText);
          reject(new Error(data?.error || `Upload failed (${xhr.status})`));
        } catch {
          reject(new Error(`Upload failed (${xhr.status})`));
        }
      }
    });

    xhr.addEventListener("error", () => {
      params.signal.removeEventListener("abort", onAbort);
      reject(new Error("Network error during upload. Check your connection and try again."));
    });

    xhr.open("POST", "/api/files");
    xhr.setRequestHeader("Authorization", `Bearer ${params.token}`);
    xhr.send(form);
  });
}

export function addItemsToHostedFileWithProgress(params: {
  fileId: string;
  files: File[];
  token: string;
  onProgress: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<HostedFileItem> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    for (const f of params.files) {
      form.append("files", f);
    }

    const onAbort = () => {
      xhr.abort();
      reject(new DOMException("Upload cancelled", "AbortError"));
    };

    if (params.signal?.aborted) {
      onAbort();
      return;
    }
    params.signal?.addEventListener("abort", onAbort, { once: true });

    xhr.upload.addEventListener("progress", (e) => {
      if (e.lengthComputable && e.total > 0) {
        params.onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)));
      }
    });

    xhr.addEventListener("load", () => {
      params.signal?.removeEventListener("abort", onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const data = JSON.parse(xhr.responseText);
          params.onProgress(100);
          resolve(data.file as HostedFileItem);
        } catch {
          reject(new Error("Invalid server response."));
        }
      } else {
        try {
          const data = JSON.parse(xhr.responseText);
          reject(new Error(data?.error || `Failed to add files (${xhr.status})`));
        } catch {
          reject(new Error(`Failed to add files (${xhr.status})`));
        }
      }
    });

    xhr.addEventListener("error", () => {
      params.signal?.removeEventListener("abort", onAbort);
      reject(new Error("Network error while adding files."));
    });

    xhr.open("POST", `/api/files/${encodeURIComponent(params.fileId)}/items`);
    xhr.setRequestHeader("Authorization", `Bearer ${params.token}`);
    xhr.send(form);
  });
}

export async function removeHostedFileItemApi(
  token: string,
  fileId: string,
  itemId: string,
): Promise<HostedFileItem> {
  const res = await fetch(
    `/api/files/${encodeURIComponent(fileId)}/items/${encodeURIComponent(itemId)}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  if (!res.ok) throw new Error(await parseJsonError(res));
  const data = await res.json();
  return data.file as HostedFileItem;
}

export function replaceDesignWithProgress(params: {
  fileId: string;
  itemId?: string;
  file: File;
  token: string;
  onProgress: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<HostedFileItem> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append("file", params.file);
    if (params.itemId) {
      form.append("itemId", params.itemId);
    }

    const onAbort = () => {
      xhr.abort();
      reject(new DOMException("Replacement cancelled", "AbortError"));
    };

    if (params.signal?.aborted) {
      onAbort();
      return;
    }
    params.signal?.addEventListener("abort", onAbort, { once: true });

    xhr.upload.addEventListener("progress", (e) => {
      if (e.lengthComputable && e.total > 0) {
        params.onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)));
      }
    });

    xhr.addEventListener("load", () => {
      params.signal?.removeEventListener("abort", onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const data = JSON.parse(xhr.responseText);
          params.onProgress(100);
          resolve(data.file as HostedFileItem);
        } catch {
          reject(new Error("Invalid server response."));
        }
      } else {
        try {
          const data = JSON.parse(xhr.responseText);
          reject(new Error(data?.error || `Replacement failed (${xhr.status})`));
        } catch {
          reject(new Error(`Replacement failed (${xhr.status})`));
        }
      }
    });

    xhr.addEventListener("error", () => {
      params.signal?.removeEventListener("abort", onAbort);
      reject(new Error("Network error during file replacement."));
    });

    xhr.open("PUT", `/api/files/${encodeURIComponent(params.fileId)}/replace`);
    xhr.setRequestHeader("Authorization", `Bearer ${params.token}`);
    xhr.send(form);
  });
}

export async function fetchHostedFiles(params: {
  token: string;
  search?: string;
  filter?: FileFilter;
  sort?: FileSort;
  page?: number;
  pageSize?: number;
}): Promise<HostedFilesResponse> {
  const qs = new URLSearchParams();
  if (params.search?.trim()) qs.set("search", params.search.trim());
  if (params.filter) qs.set("filter", params.filter);
  if (params.sort) qs.set("sort", params.sort);
  if (params.page) qs.set("page", String(params.page));
  if (params.pageSize) qs.set("pageSize", String(params.pageSize));

  const res = await fetch(`/api/files?${qs.toString()}`, {
    headers: { Authorization: `Bearer ${params.token}` },
  });
  if (!res.ok) throw new Error(await parseJsonError(res));
  return res.json();
}

export async function updateHostedFileDetails(params: {
  token: string;
  fileId: string;
  title: string;
  description: string;
  visibility: FileVisibility;
}): Promise<HostedFileItem> {
  const res = await fetch(`/api/files/${encodeURIComponent(params.fileId)}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${params.token}`,
    },
    body: JSON.stringify({
      title: params.title,
      description: params.description,
      visibility: params.visibility,
    }),
  });
  if (!res.ok) throw new Error(await parseJsonError(res));
  const data = await res.json();
  return data.file as HostedFileItem;
}

export async function removeHostedFile(token: string, fileId: string): Promise<void> {
  const res = await fetch(`/api/files/${encodeURIComponent(fileId)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(await parseJsonError(res));
}

export async function fetchHostedAnalytics(token: string): Promise<AnalyticsResponse> {
  const res = await fetch("/api/analytics", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(await parseJsonError(res));
  return res.json();
}

export async function updateUploadLimit(token: string, maxUploadSizeMb: number): Promise<number> {
  const res = await fetch("/api/settings", {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ maxUploadSizeMb }),
  });
  if (!res.ok) throw new Error(await parseJsonError(res));
  const data = await res.json();
  return data.maxUploadSizeMb;
}

export async function fetchPublicHostedFile(
  fileId: string,
  token?: string | null,
): Promise<{ file: HostedFileItem; isOwner: boolean }> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`/api/public/files/${encodeURIComponent(fileId)}`, { headers });
  if (!res.ok) {
    let errMsg = `Unable to load file (${res.status})`;
    let requiresAuth = false;
    try {
      const body = await res.json();
      if (body?.error) errMsg = String(body.error);
      if (body?.requiresAuth) requiresAuth = true;
    } catch {
      // ignore
    }
    const err = new Error(errMsg) as Error & { status?: number; requiresAuth?: boolean };
    err.status = res.status;
    err.requiresAuth = requiresAuth;
    throw err;
  }
  return res.json();
}

export async function recordPublicFileEvent(
  fileId: string,
  eventType: "view" | "download" | "qr_scan",
  token?: string | null,
): Promise<void> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  await fetch(`/api/public/files/${encodeURIComponent(fileId)}/events`, {
    method: "POST",
    headers,
    body: JSON.stringify({ eventType }),
  }).catch(() => {});
}
