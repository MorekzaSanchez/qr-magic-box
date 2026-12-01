import { useCallback, useEffect, useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "@/hooks/use-toast";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FilePlus2,
  FileText,
  Files,
  FolderOpen,
  Globe,
  ImageIcon,
  Loader2,
  Lock,
  Pencil,
  QrCode,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { formatBytes, validateClientFile } from "@/lib/fileValidation";
import {
  addItemsToHostedFileWithProgress,
  downloadHostedBundleZip,
  downloadHostedOriginal,
  fetchHostedFiles,
  removeHostedFile,
  removeHostedFileItemApi,
  replaceDesignWithProgress,
  updateHostedFileDetails,
} from "@/lib/hostedFilesApi";
import {
  deleteHostedFileInFirestore,
  replaceHostedFileInFirestore,
  updateHostedFileInFirestore,
} from "@/lib/firestoreFiles";
import type { QrRenderConfig } from "@/lib/qrEngine";
import type {
  FileFilter,
  FileSort,
  FileVisibility,
  HostedFileItem,
} from "@/types/hostedFiles";
import { HostedFileImage } from "./HostedFileImage";
import { HostedQrPreviewModal } from "./HostedQrPreviewModal";

interface MyHostedFilesSectionProps {
  refreshSignal: number;
  qrConfig: QrRenderConfig;
  onCustomizeQr: (url: string) => void;
  onRequestUploadTab: () => void;
}

const FILTER_OPTIONS: Array<{ value: FileFilter; label: string }> = [
  { value: "all", label: "All Files" },
  { value: "images", label: "Images" },
  { value: "pdfs", label: "PDFs" },
  { value: "recent", label: "Recently Uploaded" },
  { value: "public", label: "Public" },
  { value: "private", label: "Private" },
];

export function MyHostedFilesSection({
  refreshSignal,
  qrConfig,
  onCustomizeQr,
  onRequestUploadTab,
}: MyHostedFilesSectionProps) {
  const { getIdToken, maxUploadSizeMb } = useAuth();
  const [items, setItems] = useState<HostedFileItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [filter, setFilter] = useState<FileFilter>("all");
  const [sort, setSort] = useState<FileSort>("newest");

  // Modals
  const [qrFile, setQrFile] = useState<HostedFileItem | null>(null);
  const [editFile, setEditFile] = useState<HostedFileItem | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editVisibility, setEditVisibility] = useState<FileVisibility>("public");
  const [editSaving, setEditSaving] = useState(false);
  const [removingItemId, setRemovingItemId] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<HostedFileItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Add files to existing host
  const addItemsInputRef = useRef<HTMLInputElement>(null);
  const [addItemsTargetId, setAddItemsTargetId] = useState<string | null>(null);
  const [addingItemsId, setAddingItemsId] = useState<string | null>(null);

  // Dynamic File Replacement state
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const [replaceTarget, setReplaceTarget] = useState<HostedFileItem | null>(null);
  const [pendingReplaceFile, setPendingReplaceFile] = useState<File | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [replaceProgress, setReplaceProgress] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  const loadFiles = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetchHostedFiles({
        token,
        search: debouncedSearch,
        filter,
        sort,
        page,
        pageSize: 9,
      });
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to load hosted files.");
    } finally {
      setLoading(false);
    }
  }, [getIdToken, debouncedSearch, filter, sort, page]);

  useEffect(() => {
    loadFiles();
  }, [loadFiles, refreshSignal]);

  const openEdit = (file: HostedFileItem) => {
    setEditFile(file);
    setEditTitle(file.title);
    setEditDescription(file.description);
    setEditVisibility(file.visibility);
  };

  const handleSaveEdit = async () => {
    if (!editFile) return;
    if (!editTitle.trim()) {
      toast({ title: "Title required", description: "Please enter a title.", variant: "destructive" });
      return;
    }
    setEditSaving(true);
    try {
      const token = await getIdToken();
      if (!token) return;
      const updated = await updateHostedFileDetails({
        token,
        fileId: editFile.id,
        title: editTitle.trim(),
        description: editDescription.trim(),
        visibility: editVisibility,
      });
      await updateHostedFileInFirestore(updated).catch(() => {});
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      setEditFile(null);
      toast({ title: "Details updated", description: updated.title });
    } catch (e: unknown) {
      toast({
        title: "Update failed",
        description: e instanceof Error ? e.message : "Could not save changes.",
        variant: "destructive",
      });
    } finally {
      setEditSaving(false);
    }
  };

  const triggerAddItemsPicker = (fileId: string) => {
    setAddItemsTargetId(fileId);
    if (addItemsInputRef.current) {
      addItemsInputRef.current.value = "";
      addItemsInputRef.current.click();
    }
  };

  const onAddItemsPicked = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !addItemsTargetId) return;
    const validFiles: File[] = [];
    for (const f of Array.from(fileList)) {
      const check = validateClientFile(f, maxUploadSizeMb);
      if (!check.ok) {
        toast({ title: "File rejected", description: check.error, variant: "destructive" });
        continue;
      }
      validFiles.push(f);
    }
    if (addItemsInputRef.current) addItemsInputRef.current.value = "";
    if (validFiles.length === 0) return;

    const token = await getIdToken();
    if (!token) return;

    setAddingItemsId(addItemsTargetId);
    try {
      const updated = await addItemsToHostedFileWithProgress({
        fileId: addItemsTargetId,
        files: validFiles,
        token,
        onProgress: () => {},
      });
      await replaceHostedFileInFirestore(updated).catch(() => {});
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      if (editFile?.id === updated.id) setEditFile(updated);
      toast({
        title: "Files added",
        description: `${updated.title} now has ${updated.itemCount} files under the same QR link.`,
      });
    } catch (e: unknown) {
      toast({
        title: "Could not add files",
        description: e instanceof Error ? e.message : "Failed to add files.",
        variant: "destructive",
      });
    } finally {
      setAddingItemsId(null);
      setAddItemsTargetId(null);
    }
  };

  const handleRemoveBundleItem = async (hostId: string, itemId: string) => {
    const token = await getIdToken();
    if (!token) return;
    setRemovingItemId(itemId);
    try {
      const updated = await removeHostedFileItemApi(token, hostId, itemId);
      await replaceHostedFileInFirestore(updated).catch(() => {});
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      if (editFile?.id === updated.id) setEditFile(updated);
      toast({ title: "File removed from host", description: `${updated.itemCount} file(s) remaining.` });
    } catch (e: unknown) {
      toast({
        title: "Could not remove file",
        description: e instanceof Error ? e.message : "Failed to remove attachment.",
        variant: "destructive",
      });
    } finally {
      setRemovingItemId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const token = await getIdToken();
      if (!token) return;
      await removeHostedFile(token, deleteTarget.id);
      await deleteHostedFileInFirestore(deleteTarget.id).catch(() => {});
      toast({ title: "File deleted", description: deleteTarget.title });
      setDeleteTarget(null);
      loadFiles();
    } catch (e: unknown) {
      toast({
        title: "Delete failed",
        description: e instanceof Error ? e.message : "Could not delete file.",
        variant: "destructive",
      });
    } finally {
      setDeleting(false);
    }
  };

  const triggerReplacePicker = (file: HostedFileItem) => {
    setReplaceTarget(file);
    if (replaceInputRef.current) {
      replaceInputRef.current.value = "";
      replaceInputRef.current.click();
    }
  };

  const onReplaceFilePicked = (picked: File | null) => {
    if (!picked || !replaceTarget) return;
    const check = validateClientFile(picked, maxUploadSizeMb);
    if (!check.ok) {
      toast({ title: "Invalid file", description: check.error, variant: "destructive" });
      setReplaceTarget(null);
      return;
    }
    setPendingReplaceFile(picked);
  };

  const handleConfirmReplace = async () => {
    if (!replaceTarget || !pendingReplaceFile) return;
    const token = await getIdToken();
    if (!token) return;

    setReplacing(true);
    setReplaceProgress(0);
    try {
      const updated = await replaceDesignWithProgress({
        fileId: replaceTarget.id,
        file: pendingReplaceFile,
        token,
        onProgress: setReplaceProgress,
      });
      await replaceHostedFileInFirestore(updated).catch(() => {});
      setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      toast({
        title: "Design replaced",
        description: `Updated to v${updated.version}. Existing QR codes and /file/${updated.id} remain unchanged.`,
      });
      setReplaceTarget(null);
      setPendingReplaceFile(null);
    } catch (e: unknown) {
      toast({
        title: "Replacement failed",
        description: e instanceof Error ? e.message : "Could not replace file.",
        variant: "destructive",
      });
    } finally {
      setReplacing(false);
      setReplaceProgress(0);
    }
  };

  const copyUrl = async (file: HostedFileItem) => {
    await navigator.clipboard.writeText(file.hostedUrl);
    toast({ title: "Copied URL", description: file.hostedUrl });
  };

  return (
    <div className="space-y-5">
      <input
        ref={replaceInputRef}
        type="file"
        accept=".png,.jpg,.jpeg,.webp,.gif,.svg,.pdf,image/png,image/jpeg,image/webp,image/gif,image/svg+xml,application/pdf"
        className="hidden"
        onChange={(e) => onReplaceFilePicked(e.target.files?.[0] ?? null)}
      />
      <input
        ref={addItemsInputRef}
        type="file"
        multiple
        accept=".png,.jpg,.jpeg,.webp,.gif,.svg,.pdf,image/png,image/jpeg,image/webp,image/gif,image/svg+xml,application/pdf"
        className="hidden"
        onChange={(e) => onAddItemsPicked(e.target.files)}
      />

      {/* Search, Filters & Sort bar */}
      <Card className="border-border/60 bg-card/60 p-4 backdrop-blur md:p-5">
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by title or filename…"
                className="h-10 pl-9"
              />
            </div>

            <div className="flex items-center gap-2">
              <Select
                value={sort}
                onValueChange={(v) => {
                  setSort(v as FileSort);
                  setPage(1);
                }}
              >
                <SelectTrigger className="h-10 w-[180px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="newest">Newest First</SelectItem>
                  <SelectItem value="oldest">Oldest First</SelectItem>
                  <SelectItem value="name">Name A–Z</SelectItem>
                  <SelectItem value="largest">Largest File</SelectItem>
                  <SelectItem value="smallest">Smallest File</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-background/50 p-1">
              {FILTER_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    setFilter(opt.value);
                    setPage(1);
                  }}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    filter === opt.value
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <span className="text-xs text-muted-foreground tabular-nums">
              {total} host{total === 1 ? "" : "s"}
            </span>
          </div>
        </div>
      </Card>

      {/* Grid */}
      {loading ? (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <Card key={idx} className="border-border/60 bg-card/60 p-4 space-y-3">
              <Skeleton className="h-40 w-full rounded-lg" />
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="h-4 w-full" />
              <div className="flex gap-2 pt-2">
                <Skeleton className="h-8 flex-1" />
                <Skeleton className="h-8 flex-1" />
              </div>
            </Card>
          ))}
        </div>
      ) : error ? (
        <Card className="border-border/60 bg-card/60 p-8 text-center">
          <p className="text-sm text-destructive">{error}</p>
          <Button variant="outline" size="sm" onClick={loadFiles} className="mt-4">
            Try again
          </Button>
        </Card>
      ) : items.length === 0 ? (
        <Card className="border-border/60 bg-card/60 p-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <FolderOpen className="h-6 w-6" />
          </div>
          <h3 className="mt-4 text-lg font-semibold">
            {debouncedSearch || filter !== "all" ? "No matching hosted files" : "No hosted files yet"}
          </h3>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            {debouncedSearch || filter !== "all"
              ? "Try clearing your search or switching filters."
              : "Upload an image or PDF design (or multiple files together) to get a permanent shareable link and customizable QR code."}
          </p>
          <Button onClick={onRequestUploadTab} className="mt-5 gap-2">
            <Upload className="h-4 w-4" /> Upload Design
          </Button>
        </Card>
      ) : (
        <>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((file) => {
              const isPdf = file.mimeType === "application/pdf";
              const fileCount = file.itemCount || file.items?.length || 1;
              return (
                <Card
                  key={file.id}
                  className="flex flex-col overflow-hidden border-border/60 bg-card/60 backdrop-blur"
                >
                  {/* Thumbnail preview */}
                  <a
                    href={`/file/${file.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group relative flex h-44 w-full items-center justify-center overflow-hidden border-b border-border/60 bg-background/50"
                  >
                    {isPdf ? (
                      <div className="flex flex-col items-center gap-2 text-muted-foreground">
                        <FileText className="h-10 w-10 text-primary" />
                        <span className="font-mono text-xs">PDF Document</span>
                      </div>
                    ) : (
                      <HostedFileImage
                        file={file}
                        item={file.items?.[0]}
                        className="h-full w-full object-contain p-2 transition-transform duration-200 group-hover:scale-[1.02]"
                      />
                    )}
                    {fileCount > 1 && (
                      <span className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-md border border-primary/40 bg-background/90 px-2 py-0.5 font-mono text-[11px] font-medium text-primary shadow-sm">
                        <Files className="h-3 w-3" /> {fileCount} files
                      </span>
                    )}
                  </a>

                  <div className="flex flex-1 flex-col justify-between gap-4 p-4">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="truncate font-semibold leading-snug" title={file.title}>
                          {file.title}
                        </h3>
                        <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                          {file.visibility === "public" ? (
                            <>
                              <Globe className="h-3.5 w-3.5 text-primary" /> Public
                            </>
                          ) : (
                            <>
                              <Lock className="h-3.5 w-3.5" /> Private
                            </>
                          )}
                        </span>
                      </div>

                      <p className="truncate font-mono text-xs text-muted-foreground">
                        {fileCount > 1
                          ? `${file.originalFilename} (+${fileCount - 1} more)`
                          : file.originalFilename}
                      </p>

                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                        <span>{fileCount > 1 ? `${fileCount} FILES` : file.fileExtension.toUpperCase()}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatBytes(file.fileSize)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{new Date(file.createdAt).toLocaleDateString()}</span>
                        {file.version > 1 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>v{file.version}</span>
                          </>
                        )}
                      </div>

                      <div className="flex items-center gap-3 pt-0.5 text-xs text-muted-foreground tabular-nums">
                        <span>{file.viewCount} views</span>
                        <span aria-hidden="true">·</span>
                        <span>{file.downloadCount} downloads</span>
                        <span aria-hidden="true">·</span>
                        <span className="text-primary">QR Ready</span>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="grid grid-cols-2 gap-2">
                      <Button size="sm" variant="default" className="gap-1.5" onClick={() => setQrFile(file)}>
                        <QrCode className="h-3.5 w-3.5" /> Generate QR
                      </Button>
                      <Button size="sm" variant="secondary" className="gap-1.5" asChild>
                        <a href={`/file/${file.id}`} target="_blank" rel="noopener noreferrer">
                          <ExternalLink className="h-3.5 w-3.5" /> View
                        </a>
                      </Button>
                      <Button size="sm" variant="outline" className="gap-1.5" onClick={() => copyUrl(file)}>
                        <Copy className="h-3.5 w-3.5" /> Copy URL
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1.5"
                        onClick={async () => {
                          try {
                            const tok = await getIdToken();
                            if (fileCount > 1) {
                              await downloadHostedBundleZip(file, tok);
                            } else {
                              await downloadHostedOriginal(file, tok);
                            }
                          } catch {
                            toast({ title: "Download failed", variant: "destructive" });
                          }
                        }}
                      >
                        <Download className="h-3.5 w-3.5" /> {fileCount > 1 ? "ZIP" : "Download"}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="gap-1.5"
                        disabled={addingItemsId === file.id}
                        onClick={() => triggerAddItemsPicker(file.id)}
                      >
                        {addingItemsId === file.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <FilePlus2 className="h-3.5 w-3.5" />
                        )}
                        Add Files
                      </Button>
                      <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => openEdit(file)}>
                        <Pencil className="h-3.5 w-3.5" /> Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="gap-1.5"
                        onClick={() => triggerReplacePicker(file)}
                      >
                        <RefreshCw className="h-3.5 w-3.5" /> Replace
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="gap-1.5 text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => setDeleteTarget(file)}
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete
                      </Button>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-2">
              <span className="text-xs text-muted-foreground tabular-nums">
                Page {page} of {totalPages}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="gap-1"
                >
                  <ChevronLeft className="h-4 w-4" /> Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="gap-1"
                >
                  Next <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      {/* QR Code Preview Modal */}
      <HostedQrPreviewModal
        file={qrFile}
        open={!!qrFile}
        onOpenChange={(open) => !open && setQrFile(null)}
        qrConfig={qrConfig}
        onCustomizeQr={onCustomizeQr}
      />

      {/* Edit Metadata & Manage Host Files Dialog */}
      <Dialog open={!!editFile} onOpenChange={(open) => !open && setEditFile(null)}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit File Host</DialogTitle>
            <DialogDescription>
              Update metadata or add/remove files without changing your hosted URL or printed QR codes.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="edit-title">Title</Label>
              <Input
                id="edit-title"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-desc">Description</Label>
              <Textarea
                id="edit-desc"
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
                className="min-h-[80px]"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Visibility</Label>
              <Select
                value={editVisibility}
                onValueChange={(v) => setEditVisibility(v as FileVisibility)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="public">Public — anyone with the link or QR can view</SelectItem>
                  <SelectItem value="private">Private — only you can view when signed in</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {editFile && (
              <div className="space-y-2 rounded-lg border border-border/70 bg-background/50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-xs font-medium">
                    Files in this host ({editFile.items?.length || 1})
                  </Label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 text-xs"
                    disabled={addingItemsId === editFile.id}
                    onClick={() => triggerAddItemsPicker(editFile.id)}
                  >
                    {addingItemsId === editFile.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <FilePlus2 className="h-3 w-3" />
                    )}
                    Add Files
                  </Button>
                </div>
                <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                  {(editFile.items || []).map((att) => (
                    <div
                      key={att.itemId}
                      className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-card/70 px-2.5 py-1.5 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {att.mimeType === "application/pdf" ? (
                          <FileText className="h-3.5 w-3.5 shrink-0 text-primary" />
                        ) : (
                          <ImageIcon className="h-3.5 w-3.5 shrink-0 text-primary" />
                        )}
                        <span className="truncate font-mono">{att.originalFilename}</span>
                        <span className="shrink-0 text-muted-foreground tabular-nums">
                          {formatBytes(att.fileSize)}
                        </span>
                      </div>
                      {(editFile.items?.length ?? 1) > 1 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={removingItemId === att.itemId}
                          onClick={() => handleRemoveBundleItem(editFile.id, att.itemId)}
                          className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
                          aria-label={`Remove ${att.originalFilename}`}
                        >
                          {removingItemId === att.itemId ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <X className="h-3.5 w-3.5" />
                          )}
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditFile(null)}>
              Cancel
            </Button>
            <Button onClick={handleSaveEdit} disabled={editSaving} className="gap-2">
              {editSaving && <Loader2 className="h-4 w-4 animate-spin" />}
              Save changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dynamic Design Replacement Confirmation Dialog */}
      <AlertDialog
        open={!!pendingReplaceFile && !!replaceTarget}
        onOpenChange={(open) => {
          if (!open && !replacing) {
            setPendingReplaceFile(null);
            setReplaceTarget(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace primary hosted design?</AlertDialogTitle>
            <AlertDialogDescription>
              You are replacing <strong>{replaceTarget?.originalFilename}</strong> with{" "}
              <strong>{pendingReplaceFile?.name}</strong> (
              {pendingReplaceFile ? formatBytes(pendingReplaceFile.size) : ""}).
              <br />
              <br />
              Your public link (<code>/file/{replaceTarget?.id}</code>) and all existing QR codes
              will stay identical and immediately serve the new design.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {replacing && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <span>Replacing design…</span>
                <span className="font-mono tabular-nums">{replaceProgress}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                <div
                  className="h-full bg-primary transition-all"
                  style={{ width: `${replaceProgress}%` }}
                />
              </div>
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={replacing}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                handleConfirmReplace();
              }}
              disabled={replacing}
            >
              {replacing ? "Replacing…" : "Confirm replacement"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && !deleting && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete hosted file?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes <strong>{deleteTarget?.title}</strong> and invalidates any QR
              codes pointing to <code>/file/{deleteTarget?.id}</code>. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                handleConfirmDelete();
              }}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? "Deleting…" : "Delete permanently"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
