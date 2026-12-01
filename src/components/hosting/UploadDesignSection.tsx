import { useEffect, useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import {
  CheckCircle2,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  FilePlus2,
  FileText,
  Files,
  Globe,
  ImageIcon,
  Loader2,
  Lock,
  Plus,
  Share2,
  SlidersHorizontal,
  Upload,
  X,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import {
  deriveTitleFromFilename,
  formatBytes,
  validateClientFile,
} from "@/lib/fileValidation";
import {
  addItemsToHostedFileWithProgress,
  downloadHostedBundleZip,
  downloadHostedOriginal,
  uploadDesignWithProgress,
} from "@/lib/hostedFilesApi";
import {
  replaceHostedFileInFirestore,
  syncHostedFileToFirestore,
} from "@/lib/firestoreFiles";
import { HostedFileImage } from "./HostedFileImage";
import {
  exportQrAsPdf,
  exportQrAsPng,
  exportQrAsSvg,
  renderQrToCanvas,
  shareQrImage,
  type QrRenderConfig,
} from "@/lib/qrEngine";
import type { FileVisibility, HostedFileItem } from "@/types/hostedFiles";

interface QueuedItem {
  localId: string;
  file: File;
  previewUrl: string | null;
  isPdf: boolean;
  title: string;
  description: string;
  visibility: FileVisibility;
  status: "queued" | "uploading" | "error" | "cancelled";
  progress: number;
  error?: string;
}

interface UploadDesignSectionProps {
  qrConfig: QrRenderConfig;
  onCustomizeQr: (url: string) => void;
  onUploaded: (file: HostedFileItem) => void;
}

function SuccessQrPreview({ url, qrConfig }: { url: string; qrConfig: QrRenderConfig }) {
  const [canvasEl, setCanvasEl] = useState<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!canvasEl) return;
    const raf = requestAnimationFrame(() => {
      renderQrToCanvas(canvasEl, url, { ...qrConfig, size: 320 }, false).catch(() => {});
    });
    return () => cancelAnimationFrame(raf);
  }, [url, qrConfig, canvasEl]);

  return (
    <div
      className="inline-flex rounded-2xl p-3.5"
      style={{ background: qrConfig.bgColor, boxShadow: "var(--shadow-glow)" }}
    >
      <canvas
        ref={setCanvasEl}
        width={320}
        height={320}
        className="block h-[184px] w-[184px] rounded-lg"
        style={{ imageRendering: "pixelated" }}
      />
    </div>
  );
}

export function UploadDesignSection({
  qrConfig,
  onCustomizeQr,
  onUploaded,
}: UploadDesignSectionProps) {
  const { maxUploadSizeMb, getIdToken } = useAuth();
  const inputRef = useRef<HTMLInputElement>(null);
  const appendInputRef = useRef<HTMLInputElement>(null);
  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const [dragging, setDragging] = useState(false);
  const [queue, setQueue] = useState<QueuedItem[]>([]);
  const [uploadedResults, setUploadedResults] = useState<HostedFileItem[]>([]);
  const [uploadingAny, setUploadingAny] = useState(false);

  // Multi-file bundling controls (active when queue.length > 1)
  const [bundleMode, setBundleMode] = useState<"single" | "separate">("single");
  const [bundleTitle, setBundleTitle] = useState("");
  const [bundleDescription, setBundleDescription] = useState("");
  const [bundleVisibility, setBundleVisibility] = useState<FileVisibility>("public");
  const [bundleProgress, setBundleProgress] = useState(0);
  const [appendTargetId, setAppendTargetId] = useState<string | null>(null);
  const [appendingId, setAppendingId] = useState<string | null>(null);

  const previewUrlsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const controllers = controllersRef.current;
    const previewUrls = previewUrlsRef.current;
    return () => {
      controllers.forEach((c) => c.abort());
      previewUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  const addFilesToQueue = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const incoming: QueuedItem[] = [];

    for (const file of Array.from(fileList)) {
      const check = validateClientFile(file, maxUploadSizeMb);
      if (!check.ok) {
        toast({
          title: "File rejected",
          description: check.error,
          variant: "destructive",
        });
        continue;
      }
      const isPdf = check.ext === "pdf";
      const previewUrl = isPdf ? null : URL.createObjectURL(file);
      if (previewUrl) previewUrlsRef.current.add(previewUrl);
      incoming.push({
        localId: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        file,
        previewUrl,
        isPdf,
        title: deriveTitleFromFilename(file.name),
        description: "",
        visibility: "public",
        status: "queued",
        progress: 0,
      });
    }

    if (incoming.length > 0) {
      setQueue((prev) => {
        const next = [...prev, ...incoming];
        if (!bundleTitle && next.length > 0) {
          setBundleTitle(
            next.length > 1
              ? `${deriveTitleFromFilename(next[0].file.name)} (+${next.length - 1})`
              : deriveTitleFromFilename(next[0].file.name),
          );
        }
        return next;
      });
    }
    if (inputRef.current) inputRef.current.value = "";
  };

  const removeQueueItem = (localId: string) => {
    const controller = controllersRef.current.get(localId);
    if (controller) {
      controller.abort();
      controllersRef.current.delete(localId);
    }
    setQueue((prev) => {
      const target = prev.find((q) => q.localId === localId);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((q) => q.localId !== localId);
    });
  };

  const cancelUpload = (localId: string) => {
    const controller = controllersRef.current.get(localId);
    if (controller) {
      controller.abort();
      controllersRef.current.delete(localId);
    }
    setQueue((prev) =>
      prev.map((q) =>
        q.localId === localId
          ? { ...q, status: "cancelled", progress: 0, error: "Upload cancelled" }
          : q,
      ),
    );
  };

  const uploadSingleQueuedItem = async (item: QueuedItem, token: string) => {
    const controller = new AbortController();
    controllersRef.current.set(item.localId, controller);

    setQueue((prev) =>
      prev.map((q) =>
        q.localId === item.localId
          ? { ...q, status: "uploading", progress: 0, error: undefined }
          : q,
      ),
    );

    try {
      const uploaded = await uploadDesignWithProgress({
        files: [item.file],
        title: item.title.trim() || deriveTitleFromFilename(item.file.name),
        description: item.description.trim(),
        visibility: item.visibility,
        token,
        signal: controller.signal,
        onProgress: (percent) => {
          setQueue((prev) =>
            prev.map((q) => (q.localId === item.localId ? { ...q, progress: percent } : q)),
          );
        },
      });

      controllersRef.current.delete(item.localId);
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      setQueue((prev) => prev.filter((q) => q.localId !== item.localId));
      setUploadedResults((prev) => [uploaded, ...prev]);
      onUploaded(uploaded);

      try {
        await syncHostedFileToFirestore(uploaded);
      } catch {
        toast({
          title: "Cloud sync warning",
          description: "File was hosted, but Firestore metadata sync did not complete.",
          variant: "destructive",
        });
      }

      toast({
        title: "Design hosted",
        description: `${uploaded.title} is live and ready to share.`,
      });
    } catch (error: unknown) {
      controllersRef.current.delete(item.localId);
      if (error instanceof DOMException && error.name === "AbortError") {
        setQueue((prev) =>
          prev.map((q) =>
            q.localId === item.localId
              ? { ...q, status: "cancelled", progress: 0, error: "Cancelled" }
              : q,
          ),
        );
        return;
      }
      const message = error instanceof Error ? error.message : "Upload failed.";
      setQueue((prev) =>
        prev.map((q) =>
          q.localId === item.localId ? { ...q, status: "error", error: message } : q,
        ),
      );
      toast({
        title: "Upload failed",
        description: message,
        variant: "destructive",
      });
    }
  };

  const uploadBundle = async (items: QueuedItem[], token: string) => {
    const controller = new AbortController();
    controllersRef.current.set("bundle", controller);
    setBundleProgress(0);
    setQueue((prev) =>
      prev.map((q) => ({ ...q, status: "uploading", progress: 0, error: undefined })),
    );

    try {
      const uploaded = await uploadDesignWithProgress({
        files: items.map((i) => i.file),
        title: bundleTitle.trim() || deriveTitleFromFilename(items[0].file.name),
        description: bundleDescription.trim(),
        visibility: bundleVisibility,
        token,
        signal: controller.signal,
        onProgress: (percent) => {
          setBundleProgress(percent);
          setQueue((prev) => prev.map((q) => ({ ...q, progress: percent })));
        },
      });

      controllersRef.current.delete("bundle");
      items.forEach((i) => {
        if (i.previewUrl) URL.revokeObjectURL(i.previewUrl);
      });
      setQueue([]);
      setBundleTitle("");
      setBundleDescription("");
      setUploadedResults((prev) => [uploaded, ...prev]);
      onUploaded(uploaded);

      try {
        await syncHostedFileToFirestore(uploaded);
      } catch {
        toast({
          title: "Cloud sync warning",
          description: "Files were hosted, but Firestore metadata sync did not complete.",
          variant: "destructive",
        });
      }

      toast({
        title: "Multi-file host created",
        description: `${uploaded.itemCount} files hosted together under "${uploaded.title}".`,
      });
    } catch (error: unknown) {
      controllersRef.current.delete("bundle");
      if (error instanceof DOMException && error.name === "AbortError") {
        setQueue((prev) =>
          prev.map((q) => ({ ...q, status: "cancelled", progress: 0, error: "Cancelled" })),
        );
        return;
      }
      const message = error instanceof Error ? error.message : "Upload failed.";
      setQueue((prev) =>
        prev.map((q) => ({ ...q, status: "error", error: message })),
      );
      toast({
        title: "Upload failed",
        description: message,
        variant: "destructive",
      });
    } finally {
      setBundleProgress(0);
    }
  };

  const handleUploadAll = async () => {
    const ready = queue.filter((q) => q.status !== "uploading");
    if (ready.length === 0) return;

    const token = await getIdToken();
    if (!token) {
      toast({
        title: "Sign in required",
        description: "Please sign in with Google to host files.",
        variant: "destructive",
      });
      return;
    }

    setUploadingAny(true);
    try {
      if (ready.length > 1 && bundleMode === "single") {
        if (ready.length > 25) {
          toast({
            title: "Too many files for one host",
            description: "A single File Host supports up to 25 files.",
            variant: "destructive",
          });
          return;
        }
        await uploadBundle(ready, token);
      } else {
        for (const item of ready) {
          await uploadSingleQueuedItem(item, token);
        }
      }
    } finally {
      setUploadingAny(false);
    }
  };

  const handleAppendFilesPicked = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !appendTargetId) return;
    const validFiles: File[] = [];
    for (const f of Array.from(fileList)) {
      const check = validateClientFile(f, maxUploadSizeMb);
      if (!check.ok) {
        toast({ title: "File rejected", description: check.error, variant: "destructive" });
        continue;
      }
      validFiles.push(f);
    }
    if (appendInputRef.current) appendInputRef.current.value = "";
    if (validFiles.length === 0) return;

    const token = await getIdToken();
    if (!token) return;

    setAppendingId(appendTargetId);
    try {
      const updated = await addItemsToHostedFileWithProgress({
        fileId: appendTargetId,
        files: validFiles,
        token,
        onProgress: () => {},
      });
      await replaceHostedFileInFirestore(updated).catch(() => {});
      setUploadedResults((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
      onUploaded(updated);
      toast({
        title: "Files added to host",
        description: `${updated.title} now holds ${updated.itemCount} files under the same QR link.`,
      });
    } catch (e: unknown) {
      toast({
        title: "Failed to add files",
        description: e instanceof Error ? e.message : "Could not add files.",
        variant: "destructive",
      });
    } finally {
      setAppendingId(null);
      setAppendTargetId(null);
    }
  };

  const copyHostedUrl = async (url: string) => {
    await navigator.clipboard.writeText(url);
    toast({ title: "Hosted URL copied", description: url });
  };

  const shareHostedDesign = async (file: HostedFileItem) => {
    try {
      const outcome = await shareQrImage({
        text: file.hostedUrl,
        config: qrConfig,
        filename: `${file.fileExtension}-qr.png`,
        title: `QR Code for ${file.title}`,
      });
      if (outcome === "shared") {
        toast({ title: "QR code shared" });
      } else if (outcome === "copied") {
        toast({ title: "QR image copied", description: "Ready to paste and share." });
      } else if (outcome === "downloaded") {
        toast({
          title: "QR image downloaded",
          description: `Saved ${file.fileExtension}-qr.png for sharing.`,
        });
      }
    } catch {
      toast({ title: "Could not share QR code", variant: "destructive" });
    }
  };

  const isMultiBundle = queue.length > 1 && bundleMode === "single";

  return (
    <div className="space-y-6">
      <input
        ref={appendInputRef}
        type="file"
        multiple
        accept=".png,.jpg,.jpeg,.webp,.gif,.svg,.pdf,image/png,image/jpeg,image/webp,image/gif,image/svg+xml,application/pdf"
        className="hidden"
        onChange={(e) => handleAppendFilesPicked(e.target.files)}
      />

      {/* Dropzone Card */}
      <Card className="border-border/60 bg-card/60 p-6 backdrop-blur md:p-8">
        <div className="space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold">Upload Design</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Host PNG, JPG, JPEG, WEBP, GIF, SVG, or PDF files (up to {maxUploadSizeMb} MB each)
                individually or bundled together in one File Host.
              </p>
            </div>
            <Button
              variant="outline"
              onClick={() => inputRef.current?.click()}
              className="gap-2 whitespace-nowrap shrink-0"
            >
              <Upload className="h-4 w-4" /> Browse files
            </Button>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              addFilesToQueue(e.dataTransfer.files);
            }}
            onClick={() => inputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-10 text-center transition-colors ${
              dragging
                ? "border-primary bg-primary/10"
                : "border-border bg-background/40 hover:border-primary/60 hover:bg-background/60"
            }`}
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/15 text-primary">
              <CloudUpload className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-medium">Drop your designs or PDFs here</p>
              <p className="text-xs text-muted-foreground">
                PNG · JPG · WEBP · GIF · SVG · PDF · Select multiple files to bundle into one link ·
                Max {maxUploadSizeMb} MB/file
              </p>
            </div>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept=".png,.jpg,.jpeg,.webp,.gif,.svg,.pdf,image/png,image/jpeg,image/webp,image/gif,image/svg+xml,application/pdf"
              className="hidden"
              onChange={(e) => addFilesToQueue(e.target.files)}
            />
          </div>

          {/* Pre-upload queue */}
          {queue.length > 0 && (
            <div className="space-y-4 pt-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm font-medium">
                  Ready to upload ({queue.length} file{queue.length === 1 ? "" : "s"})
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={uploadingAny}
                    onClick={() => inputRef.current?.click()}
                    className="gap-1.5"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add more
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={uploadingAny}
                    onClick={() => {
                      queue.forEach((q) => {
                        if (q.previewUrl) URL.revokeObjectURL(q.previewUrl);
                      });
                      setQueue([]);
                      setBundleTitle("");
                      setBundleDescription("");
                    }}
                  >
                    Clear queue
                  </Button>
                  <Button
                    onClick={handleUploadAll}
                    disabled={uploadingAny}
                    className="gap-2 whitespace-nowrap shrink-0"
                  >
                    {uploadingAny ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CloudUpload className="h-4 w-4" />
                    )}
                    {uploadingAny
                      ? "Uploading…"
                      : isMultiBundle
                      ? `Host ${queue.length} files in 1 link`
                      : `Host ${queue.length} file${queue.length === 1 ? "" : "s"}`}
                  </Button>
                </div>
              </div>

              {/* Bundle mode toggle when multiple files queued */}
              {queue.length > 1 && (
                <div className="rounded-xl border border-primary/30 bg-primary/5 p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-sm font-medium">
                      <Files className="h-4 w-4 text-primary" />
                      <span>Multi-file hosting mode</span>
                    </div>
                    <div className="flex rounded-lg border border-border bg-background/70 p-1">
                      <button
                        type="button"
                        disabled={uploadingAny}
                        onClick={() => setBundleMode("single")}
                        className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                          bundleMode === "single"
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        One File Host (1 QR)
                      </button>
                      <button
                        type="button"
                        disabled={uploadingAny}
                        onClick={() => setBundleMode("separate")}
                        className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                          bundleMode === "separate"
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        Separate Hosts ({queue.length} QRs)
                      </button>
                    </div>
                  </div>

                  {isMultiBundle && (
                    <div className="space-y-3 border-t border-border/50 pt-3">
                      <div className="grid gap-3 sm:grid-cols-[1fr_170px]">
                        <div className="space-y-1">
                          <Label className="text-xs">File Host Title</Label>
                          <Input
                            value={bundleTitle}
                            disabled={uploadingAny}
                            onChange={(e) => setBundleTitle(e.target.value)}
                            placeholder="e.g. Company Brochure & Price List"
                            className="h-9"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Visibility</Label>
                          <Select
                            value={bundleVisibility}
                            disabled={uploadingAny}
                            onValueChange={(v) => setBundleVisibility(v as FileVisibility)}
                          >
                            <SelectTrigger className="h-9">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="public">
                                <span className="flex items-center gap-1.5">
                                  <Globe className="h-3.5 w-3.5" /> Public
                                </span>
                              </SelectItem>
                              <SelectItem value="private">
                                <span className="flex items-center gap-1.5">
                                  <Lock className="h-3.5 w-3.5" /> Private
                                </span>
                              </SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">Description (optional)</Label>
                        <Textarea
                          value={bundleDescription}
                          disabled={uploadingAny}
                          onChange={(e) => setBundleDescription(e.target.value)}
                          placeholder="Optional notes shown on the hosted viewer page"
                          className="min-h-[56px] text-xs"
                        />
                      </div>
                      {uploadingAny && (
                        <div className="space-y-1.5 pt-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-muted-foreground">
                              Uploading {queue.length} files into one host…
                            </span>
                            <span className="font-mono tabular-nums text-primary">
                              {bundleProgress}%
                            </span>
                          </div>
                          <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                            <div
                              className="h-full bg-primary transition-all"
                              style={{ width: `${bundleProgress}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-3">
                {queue.map((item) => (
                  <div
                    key={item.localId}
                    className="rounded-xl border border-border/70 bg-background/50 p-4"
                  >
                    <div className="flex flex-col gap-4 md:flex-row">
                      {/* Preview */}
                      <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/40">
                        {item.isPdf ? (
                          <div className="flex flex-col items-center gap-1 text-muted-foreground">
                            <FileText className="h-6 w-6 text-primary" />
                            <span className="text-[10px] font-mono">PDF</span>
                          </div>
                        ) : item.previewUrl ? (
                          <img
                            src={item.previewUrl}
                            alt={item.file.name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <ImageIcon className="h-6 w-6 text-muted-foreground" />
                        )}
                      </div>

                      {/* Metadata inputs */}
                      <div className="min-w-0 flex-1 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate font-mono text-xs text-muted-foreground">
                              {item.file.name} · {formatBytes(item.file.size)} ·{" "}
                              {(item.file.type || "detected").toUpperCase()}
                            </p>
                          </div>
                          {item.status === "uploading" && !isMultiBundle ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => cancelUpload(item.localId)}
                              className="h-7 gap-1 text-xs"
                            >
                              <X className="h-3.5 w-3.5" /> Cancel
                            </Button>
                          ) : (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={uploadingAny}
                              onClick={() => removeQueueItem(item.localId)}
                              className="h-7 gap-1 text-xs text-muted-foreground"
                            >
                              <X className="h-3.5 w-3.5" /> Remove
                            </Button>
                          )}
                        </div>

                        {!isMultiBundle && (
                          <>
                            <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
                              <div className="space-y-1">
                                <Label className="text-xs">Title</Label>
                                <Input
                                  value={item.title}
                                  disabled={item.status === "uploading"}
                                  onChange={(e) =>
                                    setQueue((prev) =>
                                      prev.map((q) =>
                                        q.localId === item.localId
                                          ? { ...q, title: e.target.value }
                                          : q,
                                      ),
                                    )
                                  }
                                  placeholder="Design title"
                                  className="h-9"
                                />
                              </div>
                              <div className="space-y-1">
                                <Label className="text-xs">Visibility</Label>
                                <Select
                                  value={item.visibility}
                                  disabled={item.status === "uploading"}
                                  onValueChange={(v) =>
                                    setQueue((prev) =>
                                      prev.map((q) =>
                                        q.localId === item.localId
                                          ? { ...q, visibility: v as FileVisibility }
                                          : q,
                                      ),
                                    )
                                  }
                                >
                                  <SelectTrigger className="h-9">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="public">
                                      <span className="flex items-center gap-1.5">
                                        <Globe className="h-3.5 w-3.5" /> Public
                                      </span>
                                    </SelectItem>
                                    <SelectItem value="private">
                                      <span className="flex items-center gap-1.5">
                                        <Lock className="h-3.5 w-3.5" /> Private
                                      </span>
                                    </SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                            </div>

                            <div className="space-y-1">
                              <Label className="text-xs">Description (optional)</Label>
                              <Textarea
                                value={item.description}
                                disabled={item.status === "uploading"}
                                onChange={(e) =>
                                  setQueue((prev) =>
                                    prev.map((q) =>
                                      q.localId === item.localId
                                        ? { ...q, description: e.target.value }
                                        : q,
                                    ),
                                  )
                                }
                                placeholder="Optional notes shown on the viewer page"
                                className="min-h-[60px] text-xs"
                              />
                            </div>

                            {item.status === "uploading" && (
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between text-xs">
                                  <span className="text-muted-foreground">Uploading to cloud…</span>
                                  <span className="font-mono tabular-nums text-primary">
                                    {item.progress}%
                                  </span>
                                </div>
                                <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                                  <div
                                    className="h-full bg-primary transition-all"
                                    style={{ width: `${item.progress}%` }}
                                  />
                                </div>
                              </div>
                            )}
                          </>
                        )}

                        {item.error && (
                          <p className="text-xs text-destructive">{item.error}</p>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </Card>

      {/* Upload Success Interface */}
      {uploadedResults.length > 0 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-primary" />
              <h3 className="text-lg font-semibold">
                Hosted &amp; Ready ({uploadedResults.length})
              </h3>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => inputRef.current?.click()}
            >
              <Plus className="h-4 w-4" /> Upload Another File
            </Button>
          </div>

          {uploadedResults.map((file) => {
            const isPdf = file.mimeType === "application/pdf";
            const fileCount = file.itemCount || file.items?.length || 1;
            return (
              <Card
                key={file.id}
                className="border-border/60 bg-card/60 p-6 backdrop-blur"
              >
                <div className="grid gap-6 lg:grid-cols-[1.2fr_auto] lg:items-center">
                  <div className="space-y-4 min-w-0">
                    <div className="flex items-start gap-4">
                      <div className="relative flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-background/60">
                        {isPdf ? (
                          <div className="flex flex-col items-center gap-1">
                            <FileText className="h-8 w-8 text-primary" />
                            <span className="font-mono text-[11px] text-muted-foreground">
                              PDF
                            </span>
                          </div>
                        ) : (
                          <HostedFileImage
                            file={file}
                            item={file.items?.[0]}
                            className="h-full w-full object-cover"
                          />
                        )}
                        {fileCount > 1 && (
                          <span className="absolute bottom-1 right-1 rounded bg-background/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary">
                            {fileCount} files
                          </span>
                        )}
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <h4 className="truncate text-lg font-semibold">{file.title}</h4>
                        <p className="truncate font-mono text-xs text-muted-foreground">
                          {fileCount > 1
                            ? `${fileCount} files bundled`
                            : file.originalFilename}{" "}
                          · {formatBytes(file.fileSize)} ·{" "}
                          {file.visibility === "public" ? "Public" : "Private"}
                        </p>
                        <div className="flex items-center gap-2 pt-1">
                          <code className="block truncate rounded-md border border-border bg-background/70 px-2.5 py-1.5 font-mono text-xs text-primary">
                            {file.hostedUrl}
                          </code>
                        </div>
                      </div>
                    </div>

                    {fileCount > 1 && file.items && (
                      <div className="flex flex-wrap gap-1.5">
                        {file.items.map((att) => (
                          <span
                            key={att.itemId}
                            className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-background/50 px-2 py-1 font-mono text-[11px] text-muted-foreground"
                          >
                            {att.mimeType === "application/pdf" ? (
                              <FileText className="h-3 w-3 text-primary" />
                            ) : (
                              <ImageIcon className="h-3 w-3 text-primary" />
                            )}
                            <span className="max-w-[160px] truncate">{att.originalFilename}</span>
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="default"
                        className="gap-1.5"
                        onClick={() => copyHostedUrl(file.hostedUrl)}
                      >
                        <Copy className="h-3.5 w-3.5" /> Copy URL
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="gap-1.5"
                        onClick={() =>
                          exportQrAsPng(
                            file.hostedUrl,
                            qrConfig,
                            false,
                            `${file.fileExtension}-qr.png`,
                          )
                        }
                      >
                        <Download className="h-3.5 w-3.5" /> Download QR (PNG)
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="gap-1.5"
                        onClick={() =>
                          exportQrAsSvg(
                            file.hostedUrl,
                            qrConfig,
                            `${file.fileExtension}-qr.svg`,
                          )
                        }
                      >
                        <Download className="h-3.5 w-3.5" /> SVG
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="gap-1.5"
                        onClick={() =>
                          exportQrAsPdf(
                            file.hostedUrl,
                            qrConfig,
                            `${file.fileExtension}-qr.pdf`,
                          )
                        }
                      >
                        <Download className="h-3.5 w-3.5" /> PDF
                      </Button>
                      <Button size="sm" variant="outline" className="gap-1.5" asChild>
                        <a href={`/file/${file.id}`} target="_blank" rel="noopener noreferrer">
                          <ExternalLink className="h-3.5 w-3.5" /> Preview Hosted Design
                        </a>
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1.5"
                        disabled={appendingId === file.id}
                        onClick={() => {
                          setAppendTargetId(file.id);
                          appendInputRef.current?.click();
                        }}
                      >
                        {appendingId === file.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <FilePlus2 className="h-3.5 w-3.5" />
                        )}
                        Add Files to Host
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
                        <Download className="h-3.5 w-3.5" />{" "}
                        {fileCount > 1 ? "Download All (.zip)" : "Download Original"}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1.5"
                        onClick={() => onCustomizeQr(file.hostedUrl)}
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" /> Customize QR Code
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1.5"
                        onClick={() => shareHostedDesign(file)}
                      >
                        <Share2 className="h-3.5 w-3.5" /> Share
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-col items-center gap-2">
                    <SuccessQrPreview url={file.hostedUrl} qrConfig={qrConfig} />
                    <span className="text-xs text-muted-foreground">
                      Scannable QR · points to hosted {fileCount > 1 ? `bundle (${fileCount})` : "design"}
                    </span>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
