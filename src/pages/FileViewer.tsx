import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import DOMPurify from "dompurify";
import * as pdfjsLib from "pdfjs-dist";
import pdfjsWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileArchive,
  FileText,
  Files,
  Globe,
  ImageIcon,
  Loader2,
  Lock,
  LogIn,
  Maximize2,
  Minimize2,
  QrCode,
  RotateCcw,
  Share2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { formatBytes } from "@/lib/fileValidation";
import {
  downloadHostedBundleZip,
  downloadHostedOriginal,
  fetchPublicHostedFile,
  getHostedContentUrl,
  recordPublicFileEvent,
} from "@/lib/hostedFilesApi";
import {
  ensureHostedFileInFirestore,
  incrementHostedFileViewCount,
  recordEventInFirestore,
  subscribeToHostedFileViewCount,
} from "@/lib/firestoreFiles";
import { DEFAULT_QR_CONFIG, exportQrAsPng, renderQrToCanvas, shareQrImage } from "@/lib/qrEngine";
import type { HostedFileAttachment, HostedFileItem } from "@/types/hostedFiles";
import { HostedFileImage } from "@/components/hosting/HostedFileImage";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

function PdfJsDocumentViewer({
  src,
  token,
}: {
  src: string;
  token: string | null;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [renderFailed, setRenderFailed] = useState(false);
  const [numPages, setNumPages] = useState(0);
  const [pageNum, setPageNum] = useState(1);
  const [scale, setScale] = useState(1.2);
  const [loadingPdf, setLoadingPdf] = useState(true);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null;
    let objectUrl: string | null = null;
    setLoadingPdf(true);
    setPdfError(null);
    setRenderFailed(false);
    setPdfDoc(null);

    (async () => {
      try {
        const headers: Record<string, string> = {};
        if (token) headers.Authorization = `Bearer ${token}`;
        const res = await fetch(src, { headers });
        if (!res.ok) throw new Error(`Failed to fetch PDF (${res.status})`);
        const blob = await res.blob();
        objectUrl = URL.createObjectURL(blob);
        if (!cancelled) setPdfBlobUrl(objectUrl);

        const data = await blob.arrayBuffer();
        const loadingTask = pdfjsLib.getDocument({ data });
        loadedDoc = await loadingTask.promise;
        if (!cancelled) {
          setPdfDoc(loadedDoc);
          setNumPages(loadedDoc.numPages);
          setPageNum(1);
        }
      } catch (e: unknown) {
        if (!cancelled) {
          setPdfError(e instanceof Error ? e.message : "Could not load PDF document.");
        }
      } finally {
        if (!cancelled) setLoadingPdf(false);
      }
    })();

    return () => {
      cancelled = true;
      loadedDoc?.destroy().catch(() => {});
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src, token]);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let renderTask: pdfjsLib.RenderTask | null = null;
    let cancelled = false;

    (async () => {
      try {
        const page = await pdfDoc.getPage(pageNum);
        if (cancelled || !canvasRef.current) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        renderTask = page.render({
          canvas,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        await renderTask.promise;
        if (!cancelled) setRenderFailed(false);
      } catch (err: unknown) {
        const name = (err as { name?: string })?.name;
        if (name !== "RenderingCancelledException" && !cancelled) {
          console.error("PDF.js render error:", err);
          setRenderFailed(true);
        }
      }
    })();

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdfDoc, pageNum, scale]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      await containerRef.current.requestFullscreen().catch(() => {});
    } else {
      await document.exitFullscreen().catch(() => {});
    }
  };

  if (loadingPdf) {
    return (
      <div className="flex h-[65vh] items-center justify-center rounded-xl border border-border/60 bg-card/50">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin text-primary" /> Loading PDF document…
        </div>
      </div>
    );
  }

  if (pdfError) {
    if (pdfBlobUrl) {
      return (
        <div className="overflow-hidden rounded-2xl border border-border/60 bg-card/70">
          <iframe
            src={pdfBlobUrl}
            title="Hosted PDF document"
            className="h-[76vh] w-full bg-white"
          />
        </div>
      );
    }
    return (
      <div className="flex h-[50vh] items-center justify-center rounded-xl border border-border/60 bg-card/50 p-6 text-center">
        <p className="text-sm text-destructive">{pdfError}</p>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="flex flex-col overflow-hidden rounded-2xl border border-border/60 bg-card/70"
    >
      {/* PDF Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 bg-background/60 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={pageNum <= 1}
            onClick={() => setPageNum((p) => Math.max(1, p - 1))}
            aria-label="Previous page"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="min-w-[84px] text-center font-mono text-xs tabular-nums">
            Page {pageNum} / {numPages}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={pageNum >= numPages}
            onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
            aria-label="Next page"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setScale((s) => Math.max(0.5, Number((s - 0.2).toFixed(2))))}
            aria-label="Zoom out"
          >
            <ZoomOut className="h-4 w-4" />
          </Button>
          <span className="min-w-[52px] text-center font-mono text-xs tabular-nums">
            {Math.round(scale * 100)}%
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setScale((s) => Math.min(3, Number((s + 0.2).toFixed(2))))}
            aria-label="Zoom in"
          >
            <ZoomIn className="h-4 w-4" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setScale(1.2)}
            aria-label="Reset zoom"
          >
            <RotateCcw className="h-4 w-4" />
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
          >
            {isFullscreen ? (
              <Minimize2 className="h-4 w-4" />
            ) : (
              <Maximize2 className="h-4 w-4" />
            )}
          </Button>
        </div>
      </div>

      {/* Scrollable High-DPI PDF Canvas */}
      <div className="max-h-[76vh] flex-1 overflow-auto bg-neutral-950/60 p-4 md:p-6">
        {renderFailed && pdfBlobUrl ? (
          <iframe
            src={pdfBlobUrl}
            title="Hosted PDF document"
            className="h-[72vh] w-full rounded bg-white"
          />
        ) : (
          <div className="mx-auto flex w-fit justify-center shadow-2xl">
            <canvas ref={canvasRef} className="block rounded bg-white" />
          </div>
        )}
      </div>
    </div>
  );
}

export default function FileViewer() {
  const { id } = useParams<{ id: string }>();
  const { user, loading: authLoading, getIdToken, signInWithGoogle } = useAuth();
  const [file, setFile] = useState<HostedFileItem | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [requiresAuth, setRequiresAuth] = useState(false);

  // Image / SVG zoom & preview state
  const [imageZoom, setImageZoom] = useState(1);
  const [blobPreviewUrl, setBlobPreviewUrl] = useState<string | null>(null);
  const [imageError, setImageError] = useState(false);
  const [sanitizedSvg, setSanitizedSvg] = useState<string>("");
  const [activeToken, setActiveToken] = useState<string | null>(null);
  const [zipBusy, setZipBusy] = useState(false);

  // QR dialog & Firebase view counter
  const [qrOpen, setQrOpen] = useState(false);
  const [qrCanvasEl, setQrCanvasEl] = useState<HTMLCanvasElement | null>(null);
  const [firebaseViewCount, setFirebaseViewCount] = useState<number | null>(null);
  const [firestoreStatsReady, setFirestoreStatsReady] = useState(false);
  const viewLoggedRef = useRef<string | null>(null);

  const items: HostedFileAttachment[] = useMemo(() => {
    if (!file) return [];
    if (file.items && file.items.length > 0) return file.items;
    return [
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
  }, [file]);

  const activeItem: HostedFileAttachment | null = useMemo(() => {
    if (items.length === 0) return null;
    if (selectedItemId) {
      const found = items.find((it) => it.itemId === selectedItemId);
      if (found) return found;
    }
    return items[0];
  }, [items, selectedItemId]);

  const loadFile = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    setImageError(false);
    setRequiresAuth(false);
    try {
      const token = await getIdToken();
      setActiveToken(token);
      const res = await fetchPublicHostedFile(id, token);
      const resolvedContentUrl = getHostedContentUrl(res.file.id, res.file.version);
      setFile({ ...res.file, contentUrl: resolvedContentUrl });

      const firstItemId = res.file.items?.[0]?.itemId ?? res.file.id;
      const requestedItem = new URLSearchParams(window.location.search).get("item");
      const validRequested = res.file.items?.some((it) => it.itemId === requestedItem);
      setSelectedItemId(validRequested && requestedItem ? requestedItem : firstItemId);

      const shouldLogView = viewLoggedRef.current !== res.file.id;
      if (shouldLogView) {
        viewLoggedRef.current = res.file.id;
        const params = new URLSearchParams(window.location.search);
        const eventType = params.get("src") === "qr" ? "qr_scan" : "view";
        recordPublicFileEvent(res.file.id, eventType, token);

        ensureHostedFileInFirestore(res.file)
          .then((ready) => {
            if (!ready) return;
            setFirestoreStatsReady(true);
            recordEventInFirestore(res.file.id, res.file.userId, eventType).catch(() => {});
            incrementHostedFileViewCount(res.file.id, res.file.userId, res.file.viewCount)
              .then((nextCount) => {
                if (typeof nextCount === "number") {
                  setFirebaseViewCount(nextCount);
                }
              })
              .catch(() => {});
          })
          .catch(() => {});
      } else {
        ensureHostedFileInFirestore(res.file)
          .then((ready) => {
            if (ready) setFirestoreStatsReady(true);
          })
          .catch(() => {});
      }
    } catch (e: unknown) {
      const err = e as Error & { requiresAuth?: boolean };
      setError(err.message || "Hosted design not found.");
      setRequiresAuth(Boolean(err.requiresAuth));
    } finally {
      setLoading(false);
    }
  }, [id, getIdToken]);

  useEffect(() => {
    setFirebaseViewCount(null);
    setFirestoreStatsReady(false);
  }, [id]);

  useEffect(() => {
    if (!authLoading) {
      loadFile();
    }
  }, [authLoading, loadFile, user?.uid]);

  useEffect(() => {
    if (!file?.id || !firestoreStatsReady) return;
    return subscribeToHostedFileViewCount(file.id, (count) => {
      setFirebaseViewCount(count);
    });
  }, [file?.id, firestoreStatsReady]);

  // Load preview for active item whenever selected item changes
  useEffect(() => {
    if (!file || !activeItem) return;
    let active = true;
    let objectUrl: string | null = null;
    setImageError(false);
    setSanitizedSvg("");
    setImageZoom(1);

    const contentUrl = getHostedContentUrl(file.id, file.version, false, activeItem.itemId);

    (async () => {
      if (activeItem.mimeType === "image/svg+xml") {
        const headers: Record<string, string> = {};
        if (activeToken) headers.Authorization = `Bearer ${activeToken}`;
        const svgRes = await fetch(contentUrl, { headers });
        if (svgRes.ok && active) {
          const rawSvg = await svgRes.text();
          const cleanSvg = DOMPurify.sanitize(rawSvg, {
            USE_PROFILES: { svg: true, svgFilters: true },
            FORBID_TAGS: ["script", "foreignObject", "iframe", "object", "embed"],
            FORBID_ATTR: ["onload", "onerror", "onclick", "onmouseover"],
          });
          setSanitizedSvg(cleanSvg);
        }
      } else if (activeItem.mimeType.startsWith("image/")) {
        if (file.visibility === "private" && activeToken) {
          const imgRes = await fetch(contentUrl, {
            headers: { Authorization: `Bearer ${activeToken}` },
          });
          if (imgRes.ok && active) {
            const b = await imgRes.blob();
            objectUrl = URL.createObjectURL(b);
            setBlobPreviewUrl(objectUrl);
          } else if (active) {
            setImageError(true);
          }
        } else if (active) {
          setBlobPreviewUrl(contentUrl);
        }
      } else if (active) {
        setBlobPreviewUrl(null);
      }
    })().catch(() => {
      if (active) setImageError(true);
    });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file, activeItem, activeToken]);

  useEffect(() => {
    if (!qrOpen || !file || !qrCanvasEl) return;
    const raf = requestAnimationFrame(() => {
      renderQrToCanvas(qrCanvasEl, file.hostedUrl, { ...DEFAULT_QR_CONFIG, size: 320 }, false).catch(
        () => {},
      );
    });
    return () => cancelAnimationFrame(raf);
  }, [qrOpen, file, qrCanvasEl]);

  const handleDownloadActive = async () => {
    if (!file || !activeItem) return;
    recordPublicFileEvent(file.id, "download", activeToken);
    recordEventInFirestore(file.id, file.userId, "download").catch(() => {});
    try {
      await downloadHostedOriginal(file, activeToken, activeItem);
    } catch {
      toast({ title: "Download failed", variant: "destructive" });
    }
  };

  const handleDownloadAllZip = async () => {
    if (!file) return;
    setZipBusy(true);
    recordPublicFileEvent(file.id, "download", activeToken);
    recordEventInFirestore(file.id, file.userId, "download").catch(() => {});
    try {
      await downloadHostedBundleZip(file, activeToken);
    } catch {
      toast({ title: "ZIP download failed", variant: "destructive" });
    } finally {
      setZipBusy(false);
    }
  };

  const handleShare = async () => {
    if (!file) return;
    if (navigator.share) {
      try {
        await navigator.share({ title: file.title, url: file.hostedUrl });
        return;
      } catch {
        // Fallback to copy
      }
    }
    await navigator.clipboard.writeText(file.hostedUrl);
    toast({ title: "Link copied", description: file.hostedUrl });
  };

  const activeContentUrl =
    file && activeItem
      ? getHostedContentUrl(file.id, file.version, false, activeItem.itemId)
      : "";

  const displayViewCount = file ? Math.max(firebaseViewCount ?? 0, file.viewCount) : 0;

  return (
    <div className="min-h-screen px-4 py-6 md:px-8 md:py-8">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* QR Forge Branded Top Bar */}
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border/60 pb-4">
          <div className="flex items-center gap-4 min-w-0">
            <Link
              to="/"
              className="flex items-center gap-2.5 text-lg font-bold tracking-tight whitespace-nowrap shrink-0 hover:text-primary transition-colors"
            >
              <img
                src="/assets/aistudio/QRForge_square_4add6a68.png"
                alt="QR Forge"
                className="h-8 w-8 rounded-lg object-cover border border-border/60"
              />
              QR Forge
            </Link>

            {file && (
              <div className="min-w-0 border-l border-border/60 pl-4">
                <h1 className="truncate text-base font-semibold md:text-lg">{file.title}</h1>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
                  <span>
                    {items.length > 1
                      ? `${items.length} FILES`
                      : (activeItem?.fileExtension || file.fileExtension).toUpperCase()}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{formatBytes(file.fileSize)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    {file.visibility === "public" ? (
                      <>
                        <Globe className="h-3 w-3 text-primary" /> Public
                      </>
                    ) : (
                      <>
                        <Lock className="h-3 w-3" /> Private
                      </>
                    )}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span
                    className="inline-flex items-center gap-1 rounded-md border border-border/60 bg-muted/40 px-2 py-0.5 text-foreground"
                    data-testid="file-view-count"
                  >
                    <Eye className="h-3 w-3 text-primary" />
                    <span>View Count:</span>
                    <strong className="font-mono">{displayViewCount.toLocaleString()}</strong>
                  </span>
                </div>
              </div>
            )}
          </div>

          {file && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setQrOpen(true)}>
                <QrCode className="h-4 w-4" /> QR Code
              </Button>
              <Button size="sm" variant="outline" className="gap-1.5" onClick={handleShare}>
                <Share2 className="h-4 w-4" /> Share
              </Button>
              {items.length > 1 && (
                <Button
                  size="sm"
                  variant="secondary"
                  className="gap-1.5"
                  disabled={zipBusy}
                  onClick={handleDownloadAllZip}
                >
                  {zipBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <FileArchive className="h-4 w-4" />
                  )}
                  Download All (.zip)
                </Button>
              )}
              <Button size="sm" variant="default" className="gap-1.5" onClick={handleDownloadActive}>
                <Download className="h-4 w-4" />{" "}
                {items.length > 1 ? "Download File" : "Download"}
              </Button>
            </div>
          )}
        </header>

        {/* Body */}
        {loading ? (
          <Card className="flex h-[65vh] flex-col items-center justify-center gap-4 border-border/60 bg-card/60 p-8 text-center">
            <div className="relative flex h-20 w-20 items-center justify-center">
              <div className="absolute -inset-1.5 animate-spin rounded-2xl border-2 border-primary/20 border-t-primary" />
              <img
                src="/assets/aistudio/QRForge_square_4add6a68.png"
                alt="QR Forge"
                className="h-16 w-16 rounded-xl border border-border/60 object-cover shadow-lg"
              />
            </div>
            <div className="space-y-1">
              <p className="text-base font-bold tracking-tight">QR Forge</p>
              <p className="text-sm text-muted-foreground">Loading hosted design…</p>
            </div>
          </Card>
        ) : error || !file || !activeItem ? (
          <Card className="mx-auto max-w-lg border-border/60 bg-card/60 p-8 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-muted text-muted-foreground">
              <Lock className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-xl font-semibold">
              {requiresAuth ? "Private Design" : "Design Unavailable"}
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">{error}</p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              {requiresAuth && (
                <Button onClick={signInWithGoogle} className="gap-2">
                  <LogIn className="h-4 w-4" /> Sign in with Google
                </Button>
              )}
              <Button variant="outline" asChild>
                <Link to="/">Back to QR Forge</Link>
              </Button>
            </div>
          </Card>
        ) : (
          <div className="space-y-4">
            {file.description && (
              <p className="text-sm text-muted-foreground">{file.description}</p>
            )}

            {/* Multi-file switcher strip */}
            {items.length > 1 && (
              <div className="rounded-2xl border border-border/60 bg-card/60 p-3 backdrop-blur">
                <div className="mb-2.5 flex items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                    <Files className="h-3.5 w-3.5 text-primary" />
                    <span>
                      Files in this host ({items.length}) — select any file to view or download
                    </span>
                  </div>
                </div>
                <div className="flex gap-2.5 overflow-x-auto pb-1">
                  {items.map((item, idx) => {
                    const selected = item.itemId === activeItem.itemId;
                    const itemIsPdf = item.mimeType === "application/pdf";
                    return (
                      <button
                        key={item.itemId}
                        type="button"
                        onClick={() => setSelectedItemId(item.itemId)}
                        className={`flex shrink-0 items-center gap-2.5 rounded-xl border p-2 text-left transition-all ${
                          selected
                            ? "border-primary bg-primary/10 shadow-sm"
                            : "border-border/60 bg-background/50 hover:border-primary/40 hover:bg-background/80"
                        }`}
                      >
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border/60 bg-muted/40">
                          {itemIsPdf ? (
                            <FileText className="h-5 w-5 text-primary" />
                          ) : (
                            <HostedFileImage
                              file={file}
                              item={item}
                              className="h-full w-full object-cover"
                            />
                          )}
                        </div>
                        <div className="min-w-0 max-w-[170px]">
                          <p className="truncate font-mono text-xs font-medium">
                            {idx + 1}. {item.originalFilename}
                          </p>
                          <p className="font-mono text-[10px] text-muted-foreground tabular-nums">
                            {item.fileExtension.toUpperCase()} · {formatBytes(item.fileSize)}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {activeItem.mimeType === "application/pdf" ? (
              <PdfJsDocumentViewer
                key={activeItem.itemId}
                src={activeContentUrl}
                token={file.visibility === "private" ? activeToken : null}
              />
            ) : (
              <div className="overflow-hidden rounded-2xl border border-border/60 bg-card/60">
                {/* Image Zoom Toolbar */}
                <div className="flex items-center justify-between border-b border-border/60 bg-background/60 px-4 py-2.5">
                  <span className="truncate font-mono text-xs text-muted-foreground flex items-center gap-1.5">
                    <ImageIcon className="h-3.5 w-3.5 text-primary shrink-0" />
                    {activeItem.originalFilename}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setImageZoom((z) => Math.max(0.25, Number((z - 0.25).toFixed(2))))}
                      aria-label="Zoom out"
                    >
                      <ZoomOut className="h-4 w-4" />
                    </Button>
                    <span className="min-w-[52px] text-center font-mono text-xs tabular-nums">
                      {Math.round(imageZoom * 100)}%
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setImageZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
                      aria-label="Zoom in"
                    >
                      <ZoomIn className="h-4 w-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setImageZoom(1)}
                      aria-label="Reset zoom"
                    >
                      <RotateCcw className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                {/* High-Resolution Aspect-Preserving Image / Sanitized SVG Stage */}
                <div className="flex max-h-[76vh] min-h-[380px] items-center justify-center overflow-auto bg-neutral-950/50 p-4 md:p-8">
                  {activeItem.mimeType === "image/svg+xml" ? (
                    <div
                      className="max-w-full transition-transform duration-150 [&>svg]:h-auto [&>svg]:min-w-[200px] [&>svg]:max-h-[68vh] [&>svg]:max-w-full"
                      style={{ transform: `scale(${imageZoom})`, transformOrigin: "center" }}
                      dangerouslySetInnerHTML={{ __html: sanitizedSvg }}
                    />
                  ) : imageError ? (
                    <div className="flex flex-col items-center gap-3 text-center text-sm text-muted-foreground">
                      <p>Image preview could not be loaded in browser.</p>
                      <Button size="sm" variant="outline" onClick={handleDownloadActive} className="gap-1.5">
                        <Download className="h-4 w-4" /> Download Original
                      </Button>
                    </div>
                  ) : (
                    <img
                      src={blobPreviewUrl || activeContentUrl}
                      alt={activeItem.originalFilename || file.title}
                      referrerPolicy="no-referrer"
                      onError={() => setImageError(true)}
                      className="max-h-[70vh] w-auto max-w-full object-contain transition-transform duration-150"
                      style={{ transform: `scale(${imageZoom})`, transformOrigin: "center" }}
                    />
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        <footer className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs text-muted-foreground">
          <Link to="/" className="inline-flex items-center gap-2 hover:text-foreground transition-colors">
            <img
              src="/assets/aistudio/QRForge_square_4add6a68.png"
              alt="QR Forge"
              className="h-4 w-4 rounded object-cover"
            />
            Powered by QR Forge
          </Link>
          {file && (
            <span className="font-mono tabular-nums">
              Version {file.version} · Updated {new Date(file.updatedAt).toLocaleDateString()}
            </span>
          )}
        </footer>
      </div>

      {/* Optional QR Code Preview Modal */}
      {file && (
        <Dialog open={qrOpen} onOpenChange={setQrOpen}>
          <DialogContent className="w-[calc(100vw-2rem)] max-w-sm overflow-hidden p-6">
            <DialogHeader className="min-w-0 pr-6 text-left">
              <DialogTitle className="flex items-center gap-2 min-w-0">
                <img
                  src="/assets/aistudio/QRForge_square_4add6a68.png"
                  alt="QR Forge"
                  className="h-6 w-6 shrink-0 rounded-md object-cover"
                />
                <span className="truncate">QR Code for {file.title}</span>
              </DialogTitle>
              <DialogDescription className="sr-only">
                Scan or download QR code for {file.title}
              </DialogDescription>
            </DialogHeader>
            <div className="flex min-w-0 flex-col items-center gap-4 pt-1">
              <div className="w-full min-w-0 rounded-lg border border-border/70 bg-muted/40 px-3 py-2">
                <p className="break-all font-mono text-[11px] leading-relaxed text-muted-foreground select-all">
                  {file.hostedUrl}
                </p>
              </div>
              <div
                className="mx-auto flex items-center justify-center rounded-2xl border border-border/40 p-4"
                style={{
                  background: DEFAULT_QR_CONFIG.bgColor,
                  boxShadow: "var(--shadow-glow)",
                }}
              >
                <canvas
                  ref={setQrCanvasEl}
                  width={320}
                  height={320}
                  className="block h-[200px] w-[200px] rounded-lg"
                  style={{ imageRendering: "pixelated" }}
                />
              </div>
              <div className="grid w-full grid-cols-2 gap-2">
                <Button
                  className="gap-2"
                  onClick={() =>
                    exportQrAsPng(
                      file.hostedUrl,
                      DEFAULT_QR_CONFIG,
                      false,
                      `${file.fileExtension}-qr.png`,
                    )
                  }
                >
                  <Download className="h-4 w-4" /> Download QR PNG
                </Button>
                <Button
                  variant="outline"
                  className="gap-2"
                  onClick={async () => {
                    try {
                      const outcome = await shareQrImage({
                        text: file.hostedUrl,
                        config: DEFAULT_QR_CONFIG,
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
                  }}
                >
                  <Share2 className="h-4 w-4" /> Share
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
