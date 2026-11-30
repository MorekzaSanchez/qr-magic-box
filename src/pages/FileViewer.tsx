import { useCallback, useEffect, useRef, useState } from "react";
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
  Globe,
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
  fetchPublicHostedFile,
  getHostedContentUrl,
  recordPublicFileEvent,
} from "@/lib/hostedFilesApi";
import { recordEventInFirestore } from "@/lib/firestoreFiles";
import { DEFAULT_QR_CONFIG, exportQrAsPng, renderQrToCanvas } from "@/lib/qrEngine";
import type { HostedFileItem } from "@/types/hostedFiles";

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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [requiresAuth, setRequiresAuth] = useState(false);

  // Image / SVG zoom & preview state
  const [imageZoom, setImageZoom] = useState(1);
  const [blobPreviewUrl, setBlobPreviewUrl] = useState<string | null>(null);
  const [imageError, setImageError] = useState(false);
  const [sanitizedSvg, setSanitizedSvg] = useState<string>("");
  const [activeToken, setActiveToken] = useState<string | null>(null);

  // QR dialog
  const [qrOpen, setQrOpen] = useState(false);
  const qrCanvasRef = useRef<HTMLCanvasElement>(null);
  const viewLoggedRef = useRef<string | null>(null);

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

      if (viewLoggedRef.current !== res.file.id) {
        viewLoggedRef.current = res.file.id;
        const params = new URLSearchParams(window.location.search);
        const eventType = params.get("src") === "qr" ? "qr_scan" : "view";
        recordPublicFileEvent(res.file.id, eventType, token);
        recordEventInFirestore(res.file.id, res.file.userId, eventType).catch(() => {});
      }

      // Load protected or public image/SVG content safely
      if (res.file.mimeType === "image/svg+xml") {
        const headers: Record<string, string> = {};
        if (token) headers.Authorization = `Bearer ${token}`;
        const svgRes = await fetch(resolvedContentUrl, { headers });
        if (svgRes.ok) {
          const rawSvg = await svgRes.text();
          const cleanSvg = DOMPurify.sanitize(rawSvg, {
            USE_PROFILES: { svg: true, svgFilters: true },
            FORBID_TAGS: ["script", "foreignObject", "iframe", "object", "embed"],
            FORBID_ATTR: ["onload", "onerror", "onclick", "onmouseover"],
          });
          setSanitizedSvg(cleanSvg);
        }
      } else if (res.file.mimeType.startsWith("image/")) {
        if (res.file.visibility === "private" && token) {
          const imgRes = await fetch(resolvedContentUrl, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (imgRes.ok) {
            const b = await imgRes.blob();
            setBlobPreviewUrl(URL.createObjectURL(b));
          } else {
            setImageError(true);
          }
        } else {
          setBlobPreviewUrl(resolvedContentUrl);
        }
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
    if (!authLoading) {
      loadFile();
    }
  }, [authLoading, loadFile, user?.uid]);

  useEffect(() => {
    return () => {
      if (blobPreviewUrl && blobPreviewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(blobPreviewUrl);
      }
    };
  }, [blobPreviewUrl]);

  useEffect(() => {
    if (!qrOpen || !file || !qrCanvasRef.current) return;
    renderQrToCanvas(qrCanvasRef.current, file.hostedUrl, { ...DEFAULT_QR_CONFIG, size: 320 }, false).catch(
      () => {},
    );
  }, [qrOpen, file]);

  const handleDownloadOriginal = async () => {
    if (!file) return;
    recordPublicFileEvent(file.id, "download", activeToken);
    recordEventInFirestore(file.id, file.userId, "download").catch(() => {});
    if (file.visibility === "private" && activeToken) {
      const res = await fetch(`/api/public/files/${file.id}/content?download=1`, {
        headers: { Authorization: `Bearer ${activeToken}` },
      });
      if (!res.ok) {
        toast({ title: "Download failed", variant: "destructive" });
        return;
      }
      const b = await res.blob();
      const url = URL.createObjectURL(b);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.originalFilename;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }

    const a = document.createElement("a");
    a.href = `/api/public/files/${file.id}/content?download=1`;
    a.download = file.originalFilename;
    a.click();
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

  return (
    <div className="min-h-screen px-4 py-6 md:px-8 md:py-8">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* QR Forge Branded Top Bar */}
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border/60 pb-4">
          <div className="flex items-center gap-4 min-w-0">
            <Link
              to="/"
              className="flex items-center gap-2 text-lg font-bold tracking-tight whitespace-nowrap shrink-0 hover:text-primary transition-colors"
            >
              <QrCode className="h-5 w-5 text-primary" />
              QR Forge
            </Link>

            {file && (
              <div className="min-w-0 border-l border-border/60 pl-4">
                <h1 className="truncate text-base font-semibold md:text-lg">{file.title}</h1>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
                  <span>{file.fileExtension.toUpperCase()}</span>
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
              <Button size="sm" variant="default" className="gap-1.5" onClick={handleDownloadOriginal}>
                <Download className="h-4 w-4" /> Download
              </Button>
            </div>
          )}
        </header>

        {/* Body */}
        {loading ? (
          <Card className="flex h-[60vh] items-center justify-center border-border/60 bg-card/60">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin text-primary" /> Loading hosted design…
            </div>
          </Card>
        ) : error || !file ? (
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

            {file.mimeType === "application/pdf" ? (
              <PdfJsDocumentViewer
                src={getHostedContentUrl(file.id, file.version)}
                token={file.visibility === "private" ? activeToken : null}
              />
            ) : (
              <div className="overflow-hidden rounded-2xl border border-border/60 bg-card/60">
                {/* Image Zoom Toolbar */}
                <div className="flex items-center justify-between border-b border-border/60 bg-background/60 px-4 py-2.5">
                  <span className="truncate font-mono text-xs text-muted-foreground">
                    {file.originalFilename}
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
                  {file.mimeType === "image/svg+xml" ? (
                    <div
                      className="max-w-full transition-transform duration-150 [&>svg]:h-auto [&>svg]:min-w-[200px] [&>svg]:max-h-[68vh] [&>svg]:max-w-full"
                      style={{ transform: `scale(${imageZoom})`, transformOrigin: "center" }}
                      dangerouslySetInnerHTML={{ __html: sanitizedSvg }}
                    />
                  ) : imageError ? (
                    <div className="flex flex-col items-center gap-3 text-center text-sm text-muted-foreground">
                      <p>Image preview could not be loaded in browser.</p>
                      <Button size="sm" variant="outline" onClick={handleDownloadOriginal} className="gap-1.5">
                        <Download className="h-4 w-4" /> Download Original
                      </Button>
                    </div>
                  ) : (
                    <img
                      src={blobPreviewUrl || getHostedContentUrl(file.id, file.version)}
                      alt={file.title}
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
          <Link to="/" className="hover:text-foreground transition-colors">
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
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle>QR Code for {file.title}</DialogTitle>
              <DialogDescription className="truncate font-mono text-xs">
                {file.hostedUrl}
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col items-center gap-4 py-2">
              <div
                className="rounded-2xl p-4"
                style={{
                  background: DEFAULT_QR_CONFIG.bgColor,
                  boxShadow: "var(--shadow-glow)",
                }}
              >
                <canvas ref={qrCanvasRef} className="block h-[200px] w-[200px] rounded-lg" />
              </div>
              <Button
                className="w-full gap-2"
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
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
