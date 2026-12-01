export type FileVisibility = "public" | "private";
export type FileFilter = "all" | "images" | "pdfs" | "recent" | "public" | "private";
export type FileSort = "newest" | "oldest" | "name" | "largest" | "smallest";

export interface HostedFileAttachment {
  itemId: string;
  originalFilename: string;
  storagePath: string;
  mimeType: string;
  fileExtension: string;
  fileSize: number;
  sha256: string;
  order: number;
  contentUrl: string;
  createdAt: string;
}

export interface HostedFileItem {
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
  hostedUrl: string;
  contentUrl: string;
  itemCount: number;
  items: HostedFileAttachment[];
  createdAt: string;
  updatedAt: string;
}

export interface HostedFilesResponse {
  items: HostedFileItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface AnalyticsResponse {
  summary: {
    totalFiles: number;
    totalViews: number;
    totalDownloads: number;
    totalQrScans: number;
    totalStorageBytes: number;
  };
  mostViewed: Array<{
    id: string;
    title: string;
    originalFilename: string;
    mimeType: string;
    visibility: FileVisibility;
    viewCount: number;
    downloadCount: number;
    qrScanCount: number;
  }>;
  recentActivity: Array<{
    id: string;
    fileId: string;
    eventType: "view" | "download" | "qr_scan";
    createdAt: string;
    fileTitle: string;
    originalFilename: string;
  }>;
  timeline: Array<{
    date: string;
    views: number;
    downloads: number;
    qrScans: number;
  }>;
}

export interface UserSettingsResponse {
  maxUploadSizeMb: number;
  minUploadSizeMb: number;
  maxConfigurableUploadSizeMb: number;
}
