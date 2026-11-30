import type {
  AnalyticsResponse,
  FileFilter,
  FileSort,
  FileVisibility,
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

export function getHostedContentUrl(fileId: string, version?: number, download = false): string {
  const params = new URLSearchParams();
  if (version !== undefined) params.set("v", String(version));
  if (download) params.set("download", "1");
  const qs = params.toString();
  return `/api/public/files/${encodeURIComponent(fileId)}/content${qs ? `?${qs}` : ""}`;
}

export async function downloadHostedOriginal(
  file: HostedFileItem,
  token?: string | null,
): Promise<void> {
  const url = getHostedContentUrl(file.id, file.version, true);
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
    a.download = file.originalFilename;
    a.click();
    URL.revokeObjectURL(objUrl);
    return;
  }

  const a = document.createElement("a");
  a.href = url;
  a.download = file.originalFilename;
  a.click();
}

export function uploadDesignWithProgress(params: {
  file: File;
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
    form.append("file", params.file);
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

export function replaceDesignWithProgress(params: {
  fileId: string;
  file: File;
  token: string;
  onProgress: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<HostedFileItem> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append("file", params.file);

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
