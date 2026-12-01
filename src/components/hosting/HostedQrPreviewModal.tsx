import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { Copy, Download, ExternalLink, Share2, SlidersHorizontal } from "lucide-react";
import type { HostedFileItem } from "@/types/hostedFiles";
import {
  exportQrAsPdf,
  exportQrAsPng,
  exportQrAsSvg,
  renderQrToCanvas,
  shareQrImage,
  type QrRenderConfig,
} from "@/lib/qrEngine";

interface HostedQrPreviewModalProps {
  file: HostedFileItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  qrConfig: QrRenderConfig;
  onCustomizeQr: (url: string) => void;
}

export function HostedQrPreviewModal({
  file,
  open,
  onOpenChange,
  qrConfig,
  onCustomizeQr,
}: HostedQrPreviewModalProps) {
  const [canvasEl, setCanvasEl] = useState<HTMLCanvasElement | null>(null);
  const [renderError, setRenderError] = useState(false);

  useEffect(() => {
    if (!open || !file || !canvasEl) return;
    let cancelled = false;
    setRenderError(false);

    const raf = requestAnimationFrame(() => {
      renderQrToCanvas(canvasEl, file.hostedUrl, { ...qrConfig, size: 320 }, false).catch(() => {
        if (!cancelled) setRenderError(true);
      });
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [open, file, qrConfig, canvasEl]);

  if (!file) return null;

  const copyUrl = async () => {
    await navigator.clipboard.writeText(file.hostedUrl);
    toast({ title: "URL copied", description: file.hostedUrl });
  };

  const shareQr = async () => {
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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-md overflow-hidden p-6">
        <DialogHeader className="min-w-0 pr-6 text-left">
          <DialogTitle className="flex items-center gap-2.5 min-w-0">
            <img
              src="/assets/aistudio/QRForge_square_4add6a68.png"
              alt="QR Forge"
              className="h-6 w-6 shrink-0 rounded-md object-cover"
            />
            <span className="truncate">QR Code for {file.title}</span>
          </DialogTitle>
          <DialogDescription className="sr-only">
            Preview, export, and share the QR code for {file.title}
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
            style={{ background: qrConfig.bgColor, boxShadow: "var(--shadow-glow)" }}
          >
            {renderError ? (
              <div className="flex h-[220px] w-[220px] items-center justify-center text-center text-xs text-muted-foreground">
                Unable to render QR preview.
              </div>
            ) : (
              <canvas
                ref={setCanvasEl}
                width={320}
                height={320}
                className="block h-[220px] w-[220px] rounded-lg"
                style={{ imageRendering: "pixelated" }}
              />
            )}
          </div>

          <div className="grid w-full grid-cols-3 gap-2">
            <Button
              variant="default"
              size="sm"
              className="gap-1.5"
              onClick={() =>
                exportQrAsPng(file.hostedUrl, qrConfig, false, `${file.fileExtension}-qr.png`)
              }
            >
              <Download className="h-3.5 w-3.5" /> PNG
            </Button>
            <Button
              variant="secondary"
              size="sm"
              className="gap-1.5"
              onClick={() =>
                exportQrAsSvg(file.hostedUrl, qrConfig, `${file.fileExtension}-qr.svg`)
              }
            >
              <Download className="h-3.5 w-3.5" /> SVG
            </Button>
            <Button
              variant="secondary"
              size="sm"
              className="gap-1.5"
              onClick={() =>
                exportQrAsPdf(file.hostedUrl, qrConfig, `${file.fileExtension}-qr.pdf`)
              }
            >
              <Download className="h-3.5 w-3.5" /> PDF
            </Button>
          </div>

          <div className="grid w-full grid-cols-2 gap-2">
            <Button variant="outline" size="sm" className="gap-1.5" onClick={copyUrl}>
              <Copy className="h-3.5 w-3.5" /> Copy URL
            </Button>
            <Button variant="outline" size="sm" className="gap-1.5" onClick={shareQr}>
              <Share2 className="h-3.5 w-3.5" /> Share
            </Button>
            <Button variant="outline" size="sm" className="gap-1.5" asChild>
              <a href={`/file/${file.id}`} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="h-3.5 w-3.5" /> Open Host
              </a>
            </Button>
            <Button
              variant="default"
              size="sm"
              className="gap-1.5"
              onClick={() => {
                onOpenChange(false);
                onCustomizeQr(file.hostedUrl);
              }}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" /> Customize QR
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
