import { useEffect, useRef } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { Copy, Download, ExternalLink, QrCode, Share2, SlidersHorizontal } from "lucide-react";
import type { HostedFileItem } from "@/types/hostedFiles";
import {
  exportQrAsPdf,
  exportQrAsPng,
  exportQrAsSvg,
  renderQrToCanvas,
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
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!open || !file || !canvasRef.current) return;
    renderQrToCanvas(canvasRef.current, file.hostedUrl, { ...qrConfig, size: 320 }, false).catch(
      () => {},
    );
  }, [open, file, qrConfig]);

  if (!file) return null;

  const copyUrl = async () => {
    await navigator.clipboard.writeText(file.hostedUrl);
    toast({ title: "URL copied", description: file.hostedUrl });
  };

  const shareUrl = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: file.title, url: file.hostedUrl });
        return;
      } catch {
        // Fallback to clipboard if user cancels or share fails
      }
    }
    await copyUrl();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <QrCode className="h-4 w-4 text-primary" />
            QR Code for {file.title}
          </DialogTitle>
          <DialogDescription className="truncate font-mono text-xs">
            {file.hostedUrl}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col items-center gap-5 py-2">
          <div
            className="rounded-2xl p-4"
            style={{ background: qrConfig.bgColor, boxShadow: "var(--shadow-glow)" }}
          >
            <canvas ref={canvasRef} className="block h-[220px] w-[220px] rounded-lg" />
          </div>

          <div className="grid w-full grid-cols-2 gap-2.5 sm:grid-cols-3">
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
              className="gap-1.5 col-span-2 sm:col-span-1"
              onClick={() =>
                exportQrAsPdf(file.hostedUrl, qrConfig, `${file.fileExtension}-qr.pdf`)
              }
            >
              <Download className="h-3.5 w-3.5" /> PDF
            </Button>
          </div>

          <div className="grid w-full grid-cols-2 gap-2.5">
            <Button variant="outline" size="sm" className="gap-1.5" onClick={copyUrl}>
              <Copy className="h-3.5 w-3.5" /> Copy URL
            </Button>
            <Button variant="outline" size="sm" className="gap-1.5" onClick={shareUrl}>
              <Share2 className="h-3.5 w-3.5" /> Share
            </Button>
            <Button variant="outline" size="sm" className="gap-1.5" asChild>
              <a href={`/file/${file.id}`} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="h-3.5 w-3.5" /> Open Design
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
