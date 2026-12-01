import { useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import jsPDF from "jspdf";
import JSZip from "jszip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { Download, QrCode, Sparkles, Layers, Loader2, ScanLine, Share2, Upload, Copy, ExternalLink, X, Camera, ImageIcon, CloudUpload, LogIn, LogOut } from "lucide-react";
import jsQR from "jsqr";
import { useAuth } from "@/contexts/AuthContext";
import { FileHostingWorkspace } from "@/components/hosting/FileHostingWorkspace";
import {
  renderQrToCanvas,
  renderQrToSvgString,
  shareQrImage,
  type QrEyeStyle,
  type QrModuleStyle,
  type QrRenderConfig,
} from "@/lib/qrEngine";

type BulkFormat = "png" | "png-transparent" | "jpeg" | "svg" | "pdf";

const slugify = (s: string, i: number) => {
  const base = s.replace(/^https?:\/\//, "").replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
  return `${String(i + 1).padStart(3, "0")}_${base || "qr"}`;
};

type ECLevel = "L" | "M" | "Q" | "H";

const Index = () => {
  const { user, signInWithGoogle, signOut } = useAuth();
  const [activeTab, setActiveTab] = useState<"single" | "bulk" | "scan" | "hosting">("single");
  const [text, setText] = useState("https://qrforge.app");
  const [size, setSize] = useState(512);
  const [margin, setMargin] = useState(2);
  const [fgColor, setFgColor] = useState("#0afba1");
  const [bgColor, setBgColor] = useState("#0f1419");
  const [ecLevel, setEcLevel] = useState<ECLevel>("H");
  const [moduleStyle, setModuleStyle] = useState<QrModuleStyle>("square");
  const [eyeStyle, setEyeStyle] = useState<QrEyeStyle>("square");
  const [svgString, setSvgString] = useState("");
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Logo overlay
  const [logoDataUrl, setLogoDataUrl] = useState<string>("");
  const [logoSize, setLogoSize] = useState(20); // % of QR width
  const [logoPadding, setLogoPadding] = useState(6); // % of QR width
  const [logoShape, setLogoShape] = useState<"square" | "circle" | "rounded">("rounded");
  const [logoBgMode, setLogoBgMode] = useState<"match" | "custom" | "none">("match");
  const [logoBgColor, setLogoBgColor] = useState("#ffffff");
  const logoInputRef = useRef<HTMLInputElement>(null);

  // The logo is kept exactly as uploaded (original bytes, no re-encoding).
  // SVG files are rasterized once at high resolution so they draw crisply.
  const handleLogoFile = async (file: File | null) => {
    if (!file) return;
    const isSvg = file.type === "image/svg+xml" || file.name.toLowerCase().endsWith(".svg");
    if (isSvg) {
      const url = URL.createObjectURL(file);
      try {
        const img = new Image();
        img.src = url;
        await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
        const w = img.naturalWidth || 1024;
        const h = img.naturalHeight || 1024;
        const maxDim = 1024;
        const scale = Math.min(maxDim / Math.max(w, h), 4);
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(w * scale));
        c.height = Math.max(1, Math.round(h * scale));
        const ctx = c.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, c.width, c.height);
        setLogoDataUrl(c.toDataURL("image/png"));
      } catch {
        toast({ title: "Could not read logo", description: "That SVG file could not be loaded.", variant: "destructive" });
      } finally {
        URL.revokeObjectURL(url);
      }
    } else {
      const reader = new FileReader();
      reader.onload = () => setLogoDataUrl(String(reader.result));
      reader.readAsDataURL(file);
    }
    // Max recovery so the code stays scannable under the logo.
    setEcLevel("H");
  };

  const loadLogoImage = async (): Promise<HTMLImageElement | null> => {
    if (!logoDataUrl) return null;
    return new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = logoDataUrl;
    });
  };

  // Progressive halving downscale keeps the logo sharp when it is much larger
  // than the target size (a single big drawImage blurs the details).
  const drawImageHighQuality = (
    ctx: CanvasRenderingContext2D,
    img: CanvasImageSource & { width: number; height: number },
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ) => {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    let src: CanvasImageSource = img;
    let sw = img.width;
    let sh = img.height;
    while (sw > dw * 2 && sh > dh * 2) {
      const nw = Math.max(1, Math.floor(sw / 2));
      const nh = Math.max(1, Math.floor(sh / 2));
      const c = document.createElement("canvas");
      c.width = nw;
      c.height = nh;
      const cctx = c.getContext("2d");
      if (!cctx) break;
      cctx.imageSmoothingEnabled = true;
      cctx.imageSmoothingQuality = "high";
      cctx.drawImage(src, 0, 0, nw, nh);
      src = c;
      sw = nw;
      sh = nh;
    }
    ctx.drawImage(src, dx, dy, dw, dh);
  };

  const drawLogoOnCanvas = async (canvas: HTMLCanvasElement, transparent: boolean) => {
    if (!logoDataUrl) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const img = await loadLogoImage();
    if (!img || !img.naturalWidth || !img.naturalHeight) return;
    const W = canvas.width;
    const target = Math.round((logoSize / 100) * W);
    const pad = Math.round((logoPadding / 100) * W);
    const x = (W - target) / 2;
    const y = (W - target) / 2;
    ctx.save();
    if (logoBgMode !== "none") {
      ctx.fillStyle = logoBgMode === "custom" ? logoBgColor : transparent ? "rgba(255,255,255,1)" : bgColor;
      if (logoShape === "circle") {
        ctx.beginPath();
        ctx.arc(W / 2, W / 2, target / 2 + pad, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(W / 2, W / 2, target / 2, 0, Math.PI * 2);
        ctx.clip();
      } else if (logoShape === "rounded") {
        const r = Math.round(target * 0.18);
        const rx = x - pad, ry = y - pad, rw = target + pad * 2, rh = target + pad * 2;
        ctx.beginPath();
        ctx.moveTo(rx + r, ry);
        ctx.arcTo(rx + rw, ry, rx + rw, ry + rh, r);
        ctx.arcTo(rx + rw, ry + rh, rx, ry + rh, r);
        ctx.arcTo(rx, ry + rh, rx, ry, r);
        ctx.arcTo(rx, ry, rx + rw, ry, r);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillRect(x - pad, y - pad, target + pad * 2, target + pad * 2);
      }
    }
    // Aspect-ratio preserved fit inside the target box (no stretching).
    const ratio = img.naturalWidth / img.naturalHeight;
    let dw = target;
    let dh = target;
    if (ratio > 1) dh = Math.max(1, Math.round(target / ratio));
    else if (ratio < 1) dw = Math.max(1, Math.round(target * ratio));
    const dx = Math.round((W - dw) / 2);
    const dy = Math.round((W - dh) / 2);
    drawImageHighQuality(ctx, img, dx, dy, dw, dh);
    ctx.restore();
  };

  const [bulkInput, setBulkInput] = useState("https://qrforge.app\nhttps://github.com\nhttps://example.com");
  const [bulkFormat, setBulkFormat] = useState<BulkFormat>("png");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkProgress, setBulkProgress] = useState(0);
  const [previewFormats, setPreviewFormats] = useState<BulkFormat[]>(["png"]);
  const togglePreviewFormat = (f: BulkFormat) =>
    setPreviewFormats((prev) => (prev.includes(f) ? prev.filter((x) => x !== f) : [...prev, f]));

  // Scanner state
  const [scanResult, setScanResult] = useState<string>("");
  const [scanPreview, setScanPreview] = useState<string>("");
  const [scanBusy, setScanBusy] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const phoneUploadRef = useRef<HTMLInputElement>(null);
  const phoneCameraRef = useRef<HTMLInputElement>(null);

  // Bulk scan state
  type BulkScanRow = { file: string; data: string; status: "ok" | "fail"; thumb: string };
  const [bulkScanBusy, setBulkScanBusy] = useState(false);
  const [bulkScanProgress, setBulkScanProgress] = useState(0);
  const [bulkScanResults, setBulkScanResults] = useState<BulkScanRow[]>([]);
  const bulkScanInputRef = useRef<HTMLInputElement>(null);

  // History (persisted)
  type HistoryEntry = { id: string; at: number; data: string; status: "ok" | "fail"; file: string; thumb: string; source: "single" | "bulk" | "camera" };
  const HISTORY_KEY = "qr_scan_history_v1";
  const HISTORY_LIMIT = 100;
  const [history, setHistory] = useState<HistoryEntry[]>(() => {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      return raw ? (JSON.parse(raw) as HistoryEntry[]) : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, HISTORY_LIMIT))); } catch { /* noop */ }
  }, [history]);
  const addHistory = (entries: HistoryEntry[]) => {
    if (!entries.length) return;
    setHistory((prev) => [...entries, ...prev].slice(0, HISTORY_LIMIT));
  };
  const clearHistory = () => setHistory([]);

  const isUrl = (s: string) => /^(https?:\/\/|mailto:|tel:|sms:|geo:)/i.test(s.trim());

  const decodeImageData = (img: HTMLImageElement | HTMLVideoElement, w: number, h: number) => {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h);
    return jsQR(data.data, data.width, data.height, { inversionAttempts: "attemptBoth" });
  };

  const handleScanFile = async (file: File) => {
    if (!file) return;
    setScanBusy(true);
    setScanResult("");
    try {
      const url = URL.createObjectURL(file);
      setScanPreview(url);
      const img = new Image();
      img.src = url;
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = rej;
      });
      const max = 1600;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const w = Math.round(img.width * scale);
      const h = Math.round(img.height * scale);
      const code = decodeImageData(img, w, h);
      const thumb = await makeThumb(file);
      if (code?.data) {
        setScanResult(code.data);
        addHistory([{ id: `${Date.now()}`, at: Date.now(), data: code.data, status: "ok", file: file.name, thumb, source: "single" }]);
        toast({ title: "QR decoded", description: code.data.slice(0, 60) });
      } else {
        addHistory([{ id: `${Date.now()}`, at: Date.now(), data: "", status: "fail", file: file.name, thumb, source: "single" }]);
        toast({ title: "No QR found", description: "Try a clearer or higher-res image.", variant: "destructive" });
      }
    } catch (e) {
      toast({ title: "Failed to scan", description: String(e), variant: "destructive" });
    } finally {
      setScanBusy(false);
    }
  };

  const stopCamera = () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraOn(false);
  };

  const startCamera = async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        toast({ title: "Camera unavailable", description: "Your browser does not support camera access. On iOS, use Safari over HTTPS.", variant: "destructive" });
        return;
      }
      setCameraOn(true);
      // Wait a frame so the <video> element is mounted before we attach the stream
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      streamRef.current = stream;
      const v = videoRef.current;
      if (v) {
        v.srcObject = stream;
        v.setAttribute("playsinline", "true");
        v.muted = true;
        try {
          await v.play();
        } catch {
          // Autoplay may require another gesture; user can tap the video
        }
      }
      const tick = () => {
        const v = videoRef.current;
        if (v && v.readyState === v.HAVE_ENOUGH_DATA) {
          const code = decodeImageData(v, v.videoWidth, v.videoHeight);
          if (code?.data) {
            setScanResult(code.data);
            addHistory([{ id: `${Date.now()}`, at: Date.now(), data: code.data, status: "ok", file: "camera", thumb: "", source: "camera" }]);
            toast({ title: "QR decoded", description: code.data.slice(0, 60) });
            stopCamera();
            return;
          }
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch (e: any) {
      stopCamera();
      const name = e?.name || "";
      const msg =
        name === "NotAllowedError"
          ? "Permission denied. Allow camera access in your browser settings."
          : name === "NotFoundError"
          ? "No camera found on this device."
          : name === "NotReadableError"
          ? "Camera is in use by another app."
          : name === "SecurityError"
          ? "Camera requires a secure (HTTPS) connection."
          : String(e?.message || e);
      toast({ title: "Camera unavailable", description: msg, variant: "destructive" });
    }
  };

  useEffect(() => () => stopCamera(), []);

  const copyResult = async () => {
    if (!scanResult) return;
    await navigator.clipboard.writeText(scanResult);
    toast({ title: "Copied", description: "Decoded data copied to clipboard." });
  };

  const clearScan = () => {
    setScanResult("");
    setScanPreview("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const decodeFileToText = async (file: File): Promise<string | null> => {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = rej;
      });
      const max = 1600;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const code = decodeImageData(img, w, h);
      return code?.data ?? null;
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const csvEscape = (s: string) => `"${s.replace(/"/g, '""')}"`;

  const makeThumb = async (file: File, max = 96): Promise<string> => {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      const ctx = c.getContext("2d");
      if (!ctx) return "";
      ctx.drawImage(img, 0, 0, w, h);
      return c.toDataURL("image/jpeg", 0.7);
    } catch {
      return "";
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const handleBulkScan = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    if (files.length > 500) {
      toast({ title: "Too many", description: "Limit is 500 images per batch.", variant: "destructive" });
      return;
    }
    setBulkScanBusy(true);
    setBulkScanProgress(0);
    setBulkScanResults([]);
    const rows: BulkScanRow[] = [];
    try {
      const arr = Array.from(files);
      for (let i = 0; i < arr.length; i++) {
        const f = arr[i];
        const thumb = await makeThumb(f);
        try {
          const data = await decodeFileToText(f);
          rows.push({ file: f.name, data: data ?? "", status: data ? "ok" : "fail", thumb });
        } catch {
          rows.push({ file: f.name, data: "", status: "fail", thumb });
        }
        setBulkScanProgress(Math.round(((i + 1) / arr.length) * 100));
      }
      setBulkScanResults(rows);
      addHistory(rows.map((r, idx) => ({
        id: `${Date.now()}_${idx}`,
        at: Date.now(),
        data: r.data,
        status: r.status,
        file: r.file,
        thumb: r.thumb,
        source: "bulk" as const,
      })));

      const zip = new JSZip();
      const csv = ["file,status,data", ...rows.map((r) => `${csvEscape(r.file)},${r.status},${csvEscape(r.data)}`)].join("\n");
      const txt = rows.map((r) => (r.status === "ok" ? r.data : `# FAILED: ${r.file}`)).join("\n");
      const okOnly = rows.filter((r) => r.status === "ok").map((r) => r.data).join("\n");
      zip.file("results.csv", csv);
      zip.file("results.txt", txt);
      zip.file("decoded-only.txt", okOnly);
      const blob = await zip.generateAsync({ type: "blob" });
      downloadBlob(blob, `qr-scan-${rows.length}.zip`);

      const okCount = rows.filter((r) => r.status === "ok").length;
      toast({ title: "Done", description: `${okCount}/${rows.length} decoded.` });
    } catch (e) {
      toast({ title: "Failed", description: String(e), variant: "destructive" });
    } finally {
      setBulkScanBusy(false);
      setBulkScanProgress(0);
      if (bulkScanInputRef.current) bulkScanInputRef.current.value = "";
    }
  };

  const bulkValues = useMemo(
    () => bulkInput.split(/\r?\n/).map((v) => v.trim()).filter(Boolean),
    [bulkInput],
  );

  // While a logo is applied, error correction is forced to High (max recovery)
  // so the QR stays scannable even with modules covered by the logo.
  const effectiveEc: ECLevel = logoDataUrl ? "H" : ecLevel;
  const opts = useMemo(
    () => ({
      errorCorrectionLevel: effectiveEc,
      margin,
      width: size,
      color: { dark: fgColor, light: bgColor },
    }),
    [effectiveEc, margin, size, fgColor, bgColor],
  );

  const qrConfig: QrRenderConfig = useMemo(
    () => ({
      size,
      margin,
      fgColor,
      bgColor,
      ecLevel: effectiveEc,
      moduleStyle,
      eyeStyle,
      logoDataUrl,
      logoSize,
      logoPadding,
      logoShape,
      logoBgMode,
      logoBgColor,
    }),
    [
      size,
      margin,
      fgColor,
      bgColor,
      effectiveEc,
      moduleStyle,
      eyeStyle,
      logoDataUrl,
      logoSize,
      logoPadding,
      logoShape,
      logoBgMode,
      logoBgColor,
    ],
  );

  const handleCustomizeHostedQr = (hostedUrl: string) => {
    setText(hostedUrl);
    setActiveTab("single");
    window.scrollTo({ top: 0, behavior: "smooth" });
    toast({
      title: "Loaded into QR Customizer",
      description: "Customize colors, patterns, logo, and export formats below.",
    });
  };

  useEffect(() => {
    if (!text.trim()) return;
    (async () => {
      if (canvasRef.current) {
        try {
          await renderQrToCanvas(canvasRef.current, text, qrConfig, false);
        } catch { /* noop */ }
      }
      try {
        const s = await renderQrToSvgString(text, qrConfig);
        setSvgString(s);
      } catch { /* noop */ }
    })();
  }, [text, qrConfig]);

  // Live bulk preview (first value) — supports multiple formats simultaneously for comparison
  const FORMAT_LABEL: Record<BulkFormat, string> = {
    png: "PNG",
    "png-transparent": "PNG · Transparent",
    jpeg: "JPEG",
    svg: "SVG",
    pdf: "PDF",
  };
  const BulkFormatPreview = ({ value, format }: { value: string; format: BulkFormat }) => {
    const ref = useRef<HTMLCanvasElement>(null);
    const [svg, setSvg] = useState("");
    useEffect(() => {
      let cancelled = false;
      (async () => {
        try {
          if (format === "svg") {
            const s = await QRCode.toString(value, { ...opts, type: "svg" });
            if (!cancelled) setSvg(s);
          } else {
            if (!cancelled) setSvg("");
            if (ref.current) {
              const transparent = format === "png-transparent";
              // PDF embeds raster image, so preview matches PNG (opaque) rendering
              const renderOpts = transparent
                ? { ...opts, width: 320, color: { dark: fgColor, light: "#0000" } }
                : { ...opts, width: 320 };
              await QRCode.toCanvas(ref.current, value, renderOpts);
              await drawLogoOnCanvas(ref.current, transparent);
              if (format === "jpeg") {
                // simulate JPEG compression artifacts in preview
                const dataUrl = ref.current.toDataURL("image/jpeg", 0.85);
                const img = new Image();
                await new Promise<void>((res) => { img.onload = () => res(); img.src = dataUrl; });
                const ctx = ref.current.getContext("2d");
                if (ctx && !cancelled) {
                  ctx.clearRect(0, 0, ref.current.width, ref.current.height);
                  ctx.drawImage(img, 0, 0);
                }
              }
            }
          }
        } catch { /* noop */ }
      })();
      return () => { cancelled = true; };
    }, [value, format]);
    const transparentBg = format === "png-transparent";
    return (
      <div className="flex flex-col items-center gap-2">
        <div
          className={`rounded-lg p-2 ${transparentBg ? "bg-[conic-gradient(at_50%_50%,#e5e7eb_0_25%,transparent_0_50%,#e5e7eb_0_75%,transparent_0)] [background-size:12px_12px]" : "bg-white"}`}
        >
          {format === "svg" ? (
            <div
              className="h-[180px] w-[180px] [&>svg]:h-full [&>svg]:w-full"
              dangerouslySetInnerHTML={{ __html: svg }}
            />
          ) : (
            <canvas ref={ref} className="h-[180px] w-[180px]" />
          )}
        </div>
        <span className="text-xs font-medium text-muted-foreground">{FORMAT_LABEL[format]}</span>
      </div>
    );
  };


  const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    toast({ title: "Downloaded", description: filename });
  };

  const downloadPNG = async (transparent: boolean) => {
    if (!text.trim()) return;
    const canvas = document.createElement("canvas");
    await renderQrToCanvas(canvas, text, qrConfig, transparent);
    canvas.toBlob((b) => b && downloadBlob(b, transparent ? "qrcode-transparent.png" : "qrcode.png"), "image/png");
  };

  const downloadJPEG = async () => {
    if (!text.trim()) return;
    const canvas = document.createElement("canvas");
    await renderQrToCanvas(canvas, text, qrConfig, false);
    canvas.toBlob((b) => b && downloadBlob(b, "qrcode.jpg"), "image/jpeg", 0.95);
  };

  const downloadSVG = () => {
    if (!svgString) return;
    downloadBlob(new Blob([svgString], { type: "image/svg+xml" }), "qrcode.svg");
  };

  const downloadPDF = async () => {
    if (!text.trim()) return;
    const canvas = document.createElement("canvas");
    await renderQrToCanvas(canvas, text, { ...qrConfig, size: 1024 }, false);
    const dataUrl = canvas.toDataURL("image/png");
    const pdf = new jsPDF({ unit: "pt", format: "a4" });
    const pageW = pdf.internal.pageSize.getWidth();
    const imgSize = 360;
    const x = (pageW - imgSize) / 2;
    pdf.addImage(dataUrl, "PNG", x, 80, imgSize, imgSize);
    pdf.setFontSize(10);
    pdf.setTextColor(120);
    const label = text.length > 80 ? text.slice(0, 80) + "…" : text;
    pdf.text(label, pageW / 2, 80 + imgSize + 30, { align: "center" });
    pdf.save("qrcode.pdf");
    toast({ title: "Downloaded", description: "qrcode.pdf" });
  };

  const shareQR = async () => {
    if (!text.trim()) return;
    try {
      const outcome = await shareQrImage({
        text,
        config: qrConfig,
        filename: "qrcode.png",
        title: "QR Forge QR Code",
      });
      if (outcome === "shared") {
        toast({ title: "QR code shared" });
      } else if (outcome === "copied") {
        toast({ title: "QR image copied", description: "Ready to paste and share." });
      } else if (outcome === "downloaded") {
        toast({ title: "QR image downloaded", description: "Saved qrcode.png for sharing." });
      }
    } catch {
      toast({ title: "Could not share QR code", variant: "destructive" });
    }
  };

  const generateBulk = async () => {
    if (bulkValues.length === 0) {
      toast({ title: "No values", description: "Paste at least one URL or text.", variant: "destructive" });
      return;
    }
    if (bulkValues.length > 500) {
      toast({ title: "Too many", description: "Limit is 500 entries per batch.", variant: "destructive" });
      return;
    }
    setBulkBusy(true);
    setBulkProgress(0);
    try {
      const renderCanvas = async (value: string, transparent = false): Promise<HTMLCanvasElement> => {
        const canvas = document.createElement("canvas");
        const renderOpts = transparent
          ? { ...opts, width: 1024, color: { dark: fgColor, light: "#0000" } }
          : { ...opts, width: 1024 };
        await QRCode.toCanvas(canvas, value, renderOpts);
        await drawLogoOnCanvas(canvas, transparent);
        return canvas;
      };
      const canvasToBlob = (canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> =>
        new Promise((res) => canvas.toBlob((b) => res(b!), type, quality));

      if (bulkFormat === "pdf") {
        const pdf = new jsPDF({ unit: "pt", format: "a4" });
        const pageW = pdf.internal.pageSize.getWidth();
        const imgSize = 360;
        const x = (pageW - imgSize) / 2;
        for (let i = 0; i < bulkValues.length; i++) {
          const value = bulkValues[i];
          const canvas = await renderCanvas(value);
          const dataUrl = canvas.toDataURL("image/png");
          if (i > 0) pdf.addPage();
          pdf.addImage(dataUrl, "PNG", x, 80, imgSize, imgSize);
          pdf.setFontSize(10);
          pdf.setTextColor(120);
          const label = value.length > 80 ? value.slice(0, 80) + "…" : value;
          pdf.text(label, pageW / 2, 80 + imgSize + 30, { align: "center" });
          setBulkProgress(Math.round(((i + 1) / bulkValues.length) * 100));
        }
        pdf.save(`qrcodes-${bulkValues.length}.pdf`);
      } else {
        if (bulkFormat === "svg" && logoDataUrl) {
          toast({ title: "Logo skipped for SVG", description: "Logo overlay is only applied to PNG/JPEG/PDF exports." });
        }
        const zip = new JSZip();
        for (let i = 0; i < bulkValues.length; i++) {
          const value = bulkValues[i];
          const name = slugify(value, i);
          if (bulkFormat === "svg") {
            const svg = await QRCode.toString(value, { ...opts, type: "svg" });
            zip.file(`${name}.svg`, svg);
          } else if (bulkFormat === "png") {
            const canvas = await renderCanvas(value);
            const blob = await canvasToBlob(canvas, "image/png");
            zip.file(`${name}.png`, blob);
          } else if (bulkFormat === "png-transparent") {
            const canvas = await renderCanvas(value, true);
            const blob = await canvasToBlob(canvas, "image/png");
            zip.file(`${name}.png`, blob);
          } else if (bulkFormat === "jpeg") {
            const canvas = await renderCanvas(value);
            const blob = await canvasToBlob(canvas, "image/jpeg", 0.95);
            zip.file(`${name}.jpg`, blob);
          }
          setBulkProgress(Math.round(((i + 1) / bulkValues.length) * 100));
        }
        const blob = await zip.generateAsync({ type: "blob" });
        downloadBlob(blob, `qrcodes-${bulkValues.length}.zip`);
      }
      toast({ title: "Done", description: `Generated ${bulkValues.length} QR codes.` });
    } catch (e) {
      toast({ title: "Failed", description: String(e), variant: "destructive" });
    } finally {
      setBulkBusy(false);
      setBulkProgress(0);
    }
  };

  return (
    <main className="min-h-screen px-4 py-8 md:py-14">
      <div className="mx-auto max-w-6xl">
        <div className="mb-6 flex items-center justify-end">
          {user ? (
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <span className="truncate max-w-[200px]">{user.email}</span>
              <Button variant="ghost" size="sm" onClick={signOut} className="h-8 gap-1.5 text-xs">
                <LogOut className="h-3.5 w-3.5" /> Sign out
              </Button>
            </div>
          ) : (
            <Button variant="outline" size="sm" onClick={signInWithGoogle} className="h-8 gap-1.5 text-xs">
              <LogIn className="h-3.5 w-3.5" /> Sign in
            </Button>
          )}
        </div>

        <header className="mb-12 text-center">
          <div className="mx-auto mb-5 flex justify-center">
            <img
              src="/assets/aistudio/QRForge_square_4add6a68.png"
              alt="QR Forge — Scan · Host · Share"
              className="h-24 w-24 rounded-2xl border border-border/60 object-cover shadow-lg md:h-28 md:w-28"
              style={{ boxShadow: "var(--shadow-glow)" }}
            />
          </div>
          <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-border bg-card/50 px-4 py-1.5 text-xs text-muted-foreground backdrop-blur">
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            Free · No sign-up · Unlimited
          </div>
          <h1 className="bg-gradient-to-br from-foreground to-muted-foreground bg-clip-text text-5xl font-bold text-transparent md:text-7xl">
            QR Forge
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-muted-foreground">
            Craft beautiful QR codes, host image &amp; PDF bundles, and export in PNG, JPEG, SVG, or PDF.
          </p>
        </header>

        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)} className="mb-6">
          <TabsList className="mx-auto grid w-full max-w-xl grid-cols-2 gap-1 h-auto sm:h-10 sm:grid-cols-4 sm:gap-0">
            <TabsTrigger value="single" className="gap-2 whitespace-nowrap"><QrCode className="h-3.5 w-3.5" /> Single</TabsTrigger>
            <TabsTrigger value="bulk" className="gap-2 whitespace-nowrap"><Layers className="h-3.5 w-3.5" /> Bulk</TabsTrigger>
            <TabsTrigger value="scan" className="gap-2 whitespace-nowrap"><ScanLine className="h-3.5 w-3.5" /> Scan</TabsTrigger>
            <TabsTrigger value="hosting" className="gap-2 whitespace-nowrap"><CloudUpload className="h-3.5 w-3.5" /> File Hosting</TabsTrigger>
          </TabsList>
          <TabsContent value="single" className="mt-6">
        <div className="grid gap-6 lg:grid-cols-[1fr_1.1fr]">
          {/* Controls */}
          <Card className="border-border/60 bg-card/60 p-6 backdrop-blur md:p-8">
            <div className="space-y-6">
              <div className="space-y-2">
                <Label htmlFor="content">Content or URL</Label>
                <Input
                  id="content"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="https://example.com"
                  className="h-11"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="fg">Foreground</Label>
                  <div className="flex items-center gap-2 rounded-md border border-input bg-background px-3 h-11">
                    <input
                      id="fg"
                      type="color"
                      value={fgColor}
                      onChange={(e) => setFgColor(e.target.value)}
                      className="h-7 w-7 cursor-pointer rounded border-0 bg-transparent"
                    />
                    <span className="font-mono text-xs text-muted-foreground">{fgColor}</span>
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="bg">Background</Label>
                  <div className="flex items-center gap-2 rounded-md border border-input bg-background px-3 h-11">
                    <input
                      id="bg"
                      type="color"
                      value={bgColor}
                      onChange={(e) => setBgColor(e.target.value)}
                      className="h-7 w-7 cursor-pointer rounded border-0 bg-transparent"
                    />
                    <span className="font-mono text-xs text-muted-foreground">{bgColor}</span>
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <Label>Size</Label>
                  <span className="font-mono text-xs text-muted-foreground">{size}px</span>
                </div>
                <Slider value={[size]} min={128} max={1024} step={32} onValueChange={(v) => setSize(v[0])} />
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <Label>Quiet zone</Label>
                  <span className="font-mono text-xs text-muted-foreground">{margin}</span>
                </div>
                <Slider value={[margin]} min={0} max={8} step={1} onValueChange={(v) => setMargin(v[0])} />
              </div>

              <div className="space-y-2">
                <Label>Error correction</Label>
                <Select value={effectiveEc} onValueChange={(v) => setEcLevel(v as ECLevel)} disabled={!!logoDataUrl}>
                  <SelectTrigger className="h-11">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="L">Low — ~7% recovery</SelectItem>
                    <SelectItem value="M">Medium — ~15% recovery</SelectItem>
                    <SelectItem value="Q">Quartile — ~25% recovery</SelectItem>
                    <SelectItem value="H">High — ~30% recovery</SelectItem>
                  </SelectContent>
                </Select>
                {logoDataUrl && (
                  <p className="text-[11px] text-muted-foreground">Locked to High (max recovery) while a logo is applied.</p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>QR pattern</Label>
                  <Select value={moduleStyle} onValueChange={(v) => setModuleStyle(v as QrModuleStyle)}>
                    <SelectTrigger className="h-10">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="square">Classic squares</SelectItem>
                      <SelectItem value="rounded">Rounded modules</SelectItem>
                      <SelectItem value="dots">Circular dots</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Eye pattern</Label>
                  <Select value={eyeStyle} onValueChange={(v) => setEyeStyle(v as QrEyeStyle)}>
                    <SelectTrigger className="h-10">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="square">Classic square</SelectItem>
                      <SelectItem value="rounded">Rounded frame</SelectItem>
                      <SelectItem value="circle">Circular ring</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-3 rounded-lg border border-border/60 bg-background/30 p-4">
                <div className="flex items-center justify-between">
                  <Label className="flex items-center gap-2"><ImageIcon className="h-4 w-4 text-primary" /> Center logo</Label>
                  {logoDataUrl && (
                    <Button variant="ghost" size="sm" onClick={() => setLogoDataUrl("")} className="h-7 gap-1 text-xs">
                      <X className="h-3 w-3" /> Remove
                    </Button>
                  )}
                </div>

                <div
                  onClick={() => logoInputRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => { e.preventDefault(); handleLogoFile(e.dataTransfer.files?.[0] ?? null); }}
                  className="flex cursor-pointer items-center gap-3 rounded-md border border-dashed border-border bg-background/40 p-3 hover:border-primary/60"
                >
                  {logoDataUrl ? (
                    <img src={logoDataUrl} alt="Logo" className="h-12 w-12 rounded object-contain bg-white/10" />
                  ) : (
                    <div className="flex h-12 w-12 items-center justify-center rounded bg-background/60 text-muted-foreground">
                      <Upload className="h-5 w-5" />
                    </div>
                  )}
                  <div className="text-xs text-muted-foreground">
                    {logoDataUrl ? "Click to replace logo" : "Upload your company logo (PNG, JPEG, SVG)"}
                  </div>
                  <input ref={logoInputRef} type="file" accept="image/*" className="hidden"
                    onChange={(e) => handleLogoFile(e.target.files?.[0] ?? null)} />
                </div>

                {logoDataUrl && (
                  <>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <Label className="text-xs">Logo size</Label>
                        <span className="font-mono text-xs text-muted-foreground">{logoSize}%</span>
                      </div>
                      <Slider value={[logoSize]} min={5} max={40} step={1} onValueChange={(v) => setLogoSize(v[0])} />
                    </div>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <Label className="text-xs">Padding</Label>
                        <span className="font-mono text-xs text-muted-foreground">{logoPadding}%</span>
                      </div>
                      <Slider value={[logoPadding]} min={0} max={20} step={1} onValueChange={(v) => setLogoPadding(v[0])} />
                    </div>
                    <div className="space-y-2">
                      <Label className="text-xs">Shape</Label>
                      <Select value={logoShape} onValueChange={(v) => setLogoShape(v as typeof logoShape)}>
                        <SelectTrigger className="h-10"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="rounded">Rounded</SelectItem>
                          <SelectItem value="square">Square</SelectItem>
                          <SelectItem value="circle">Circle</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label className="text-xs">Background</Label>
                      <Select value={logoBgMode} onValueChange={(v) => setLogoBgMode(v as typeof logoBgMode)}>
                        <SelectTrigger className="h-10"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="match">Match QR background</SelectItem>
                          <SelectItem value="custom">Custom colour</SelectItem>
                          <SelectItem value="none">None (see-through)</SelectItem>
                        </SelectContent>
                      </Select>
                      {logoBgMode === "custom" && (
                        <div className="flex items-center gap-2 rounded-md border border-input bg-background px-3 h-11">
                          <input
                            type="color"
                            value={logoBgColor}
                            onChange={(e) => setLogoBgColor(e.target.value)}
                            className="h-7 w-7 cursor-pointer rounded border-0 bg-transparent"
                            aria-label="Logo background colour"
                          />
                          <span className="font-mono text-xs text-muted-foreground">{logoBgColor}</span>
                        </div>
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground">Your logo is drawn from the original uploaded file — it is never regenerated or re-compressed. Error correction stays at High for reliable scanning.</p>
                  </>
                )}
              </div>
            </div>
          </Card>

          {/* Preview */}
          <Card
            className="flex flex-col items-center justify-between gap-6 border-border/60 bg-card/60 p-6 backdrop-blur md:p-8"
            style={{ boxShadow: "var(--shadow-card)" }}
          >
            <div className="flex w-full flex-1 items-center justify-center">
              <div
                className="rounded-2xl p-4 transition-all"
                style={{ background: bgColor, boxShadow: "var(--shadow-glow)" }}
              >
                <canvas
                  ref={canvasRef}
                  className="block max-h-[360px] max-w-full rounded-lg"
                  style={{ imageRendering: "pixelated" }}
                />
              </div>
            </div>

            <div className="grid w-full grid-cols-2 gap-3 sm:grid-cols-3">
              <Button onClick={() => downloadPNG(false)} className="gap-2" variant="default">
                <Download className="h-4 w-4" /> PNG
              </Button>
              <Button onClick={() => downloadPNG(true)} className="gap-2" variant="secondary">
                <Download className="h-4 w-4" /> PNG · Transparent
              </Button>
              <Button onClick={downloadJPEG} className="gap-2" variant="secondary">
                <Download className="h-4 w-4" /> JPEG
              </Button>
              <Button onClick={downloadSVG} className="gap-2" variant="secondary">
                <Download className="h-4 w-4" /> SVG
              </Button>
              <Button onClick={downloadPDF} className="gap-2" variant="secondary">
                <Download className="h-4 w-4" /> PDF
              </Button>
              <Button onClick={shareQR} disabled={!text.trim()} className="gap-2" variant="outline">
                <Share2 className="h-4 w-4" /> Share
              </Button>
            </div>
          </Card>
        </div>
          </TabsContent>

          <TabsContent value="bulk" className="mt-6">
            <Card className="border-border/60 bg-card/60 p-6 backdrop-blur md:p-8">
              <div className="space-y-6">
                <div className="space-y-2">
                  <Label htmlFor="bulk">Paste URLs or text — one per line</Label>
                  <Textarea
                    id="bulk"
                    value={bulkInput}
                    onChange={(e) => setBulkInput(e.target.value)}
                    placeholder={"https://example.com\nhttps://another.com\nAny text value"}
                    className="min-h-[220px] font-mono text-sm"
                  />
                  <p className="text-xs text-muted-foreground">
                    {bulkValues.length} entr{bulkValues.length === 1 ? "y" : "ies"} · uses current color, size & error correction settings · max 500
                  </p>
                </div>

                <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
                  <div className="space-y-2">
                    <Label>Output format</Label>
                    <Select value={bulkFormat} onValueChange={(v) => setBulkFormat(v as BulkFormat)}>
                      <SelectTrigger className="h-11">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="png">PNG (.zip)</SelectItem>
                        <SelectItem value="png-transparent">PNG · Transparent (.zip)</SelectItem>
                        <SelectItem value="jpeg">JPEG (.zip)</SelectItem>
                        <SelectItem value="svg">SVG (.zip)</SelectItem>
                        <SelectItem value="pdf">PDF (multi-page)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <Button onClick={generateBulk} disabled={bulkBusy} className="h-11 gap-2">
                    {bulkBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                    {bulkBusy ? `Generating ${bulkProgress}%` : `Generate ${bulkValues.length || ""}`}
                  </Button>
                </div>

                {bulkBusy && (
                  <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                    <div
                      className="h-full bg-primary transition-all"
                      style={{ width: `${bulkProgress}%` }}
                    />
                  </div>
                )}

                <div className="rounded-xl border border-border/60 bg-background/40 p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <Label className="text-xs uppercase tracking-wide text-muted-foreground">
                      Live preview · compare formats
                    </Label>
                    <span className="text-xs text-muted-foreground">
                      {bulkValues[0] ? `First entry${logoDataUrl ? " · with logo" : ""}` : "Add an entry to preview"}
                    </span>
                  </div>
                  <div className="mb-4 flex flex-wrap gap-2">
                    {(["png", "png-transparent", "jpeg", "svg", "pdf"] as BulkFormat[]).map((f) => {
                      const active = previewFormats.includes(f);
                      return (
                        <button
                          key={f}
                          type="button"
                          onClick={() => togglePreviewFormat(f)}
                          className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                            active
                              ? "border-primary bg-primary/15 text-primary"
                              : "border-border/60 bg-background/60 text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {FORMAT_LABEL[f]}
                        </button>
                      );
                    })}
                  </div>
                  {bulkValues[0] ? (
                    previewFormats.length === 0 ? (
                      <div className="flex h-[180px] items-center justify-center rounded-lg border border-dashed border-border/60 text-xs text-muted-foreground">
                        Toggle one or more formats above to preview
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-start justify-center gap-4">
                        {previewFormats.map((f) => (
                          <BulkFormatPreview key={f} value={bulkValues[0]} format={f} />
                        ))}
                      </div>
                    )
                  ) : (
                    <div className="flex h-[180px] items-center justify-center rounded-lg border border-dashed border-border/60 text-xs text-muted-foreground">
                      No entries yet
                    </div>
                  )}
                  {previewFormats.includes("svg") && logoDataUrl && (
                    <p className="mt-3 text-center text-xs text-muted-foreground">
                      Note: logo overlay is applied to PNG/JPEG/PDF only, not SVG.
                    </p>
                  )}
                  {previewFormats.includes("pdf") && (
                    <p className="mt-1 text-center text-xs text-muted-foreground">
                      PDF embeds the PNG raster — preview matches PNG output.
                    </p>
                  )}
                </div>
              </div>
            </Card>
          </TabsContent>

          <TabsContent value="scan" className="mt-6 space-y-6">
            <div className="grid gap-6 lg:grid-cols-2">
              <Card className="border-border/60 bg-card/60 p-6 backdrop-blur md:p-8">
                <div className="space-y-6">
                  <div>
                    <h2 className="text-lg font-semibold">Decode a QR code</h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Upload an image or scan with your camera. Everything runs locally.
                    </p>
                  </div>

                  {/* Upload fallback — optimized for phone */}
                  <div className="space-y-3 rounded-xl border border-border bg-background/40 p-5">
                    <div className="flex items-center gap-2">
                      <Upload className="h-4 w-4 text-muted-foreground" />
                      <h3 className="text-sm font-medium">Upload from device</h3>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      If camera scanning does not work, upload a saved image or take a new photo.
                    </p>
                    <div className="grid grid-cols-2 gap-3">
                      <Button
                        variant="outline"
                        className="gap-2"
                        onClick={() => phoneUploadRef.current?.click()}
                      >
                        <ImageIcon className="h-4 w-4" /> Gallery
                      </Button>
                      <Button
                        variant="outline"
                        className="gap-2"
                        onClick={() => phoneCameraRef.current?.click()}
                      >
                        <Camera className="h-4 w-4" /> Take Photo
                      </Button>
                    </div>
                    <input
                      ref={phoneUploadRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleScanFile(f);
                      }}
                    />
                    <input
                      ref={phoneCameraRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleScanFile(f);
                      }}
                    />

                    {/* Desktop drag-and-drop fallback */}
                    <div
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        const f = e.dataTransfer.files?.[0];
                        if (f) handleScanFile(f);
                      }}
                      onClick={() => fileInputRef.current?.click()}
                      className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-border bg-background/30 p-4 text-center transition-colors hover:border-primary/60 hover:bg-background/50"
                    >
                      <p className="text-xs font-medium text-muted-foreground">Or drop an image here</p>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleScanFile(f);
                        }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="h-px flex-1 bg-border" />
                    <span className="text-xs text-muted-foreground">or use live camera</span>
                    <div className="h-px flex-1 bg-border" />
                  </div>

                  <div className="space-y-3">
                    <div className="overflow-hidden rounded-xl border border-border bg-black/40 aspect-video flex items-center justify-center">
                      {cameraOn ? (
                        <video ref={videoRef} className="h-full w-full object-cover" muted playsInline />
                      ) : (
                        <div className="text-center text-sm text-muted-foreground">
                          <Camera className="mx-auto mb-2 h-8 w-8" />
                          Camera is off
                        </div>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <Button onClick={startCamera} disabled={cameraOn} className="gap-2">
                        <Camera className="h-4 w-4" /> Start camera
                      </Button>
                      <Button onClick={stopCamera} disabled={!cameraOn} variant="secondary" className="gap-2">
                        <X className="h-4 w-4" /> Stop
                      </Button>
                    </div>
                  </div>
                </div>
              </Card>

              <Card className="border-border/60 bg-card/60 p-6 backdrop-blur md:p-8">
                <div className="space-y-5">
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-semibold">Scan result</h2>
                    {(scanResult || scanPreview) && (
                      <Button onClick={clearScan} variant="ghost" size="sm" className="gap-1.5">
                        <X className="h-3.5 w-3.5" /> Clear
                      </Button>
                    )}
                  </div>

                  {scanPreview && (
                    <div className="overflow-hidden rounded-xl border border-border bg-black/30 p-2">
                      <img src={scanPreview} alt="Uploaded QR" className="mx-auto max-h-64 rounded" />
                    </div>
                  )}

                  {scanBusy ? (
                    <div className="flex items-center gap-2 rounded-lg border border-border bg-background/40 p-4 text-sm text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin" /> Decoding…
                    </div>
                  ) : scanResult ? (
                    <>
                      <div className="space-y-2">
                        <Label className="text-xs uppercase tracking-wide text-primary">Decoded data</Label>
                        <div className="break-all rounded-lg border border-border bg-background/60 p-4 font-mono text-sm">
                          {scanResult}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        {isUrl(scanResult) && (
                          <Button asChild className="gap-2 col-span-2">
                            <a href={scanResult} target="_blank" rel="noopener noreferrer">
                              <ExternalLink className="h-4 w-4" /> Open link
                            </a>
                          </Button>
                        )}
                        <Button onClick={copyResult} variant="secondary" className="gap-2 col-span-2">
                          <Copy className="h-4 w-4" /> Copy data
                        </Button>
                      </div>
                    </>
                  ) : (
                    <div className="rounded-lg border border-dashed border-border bg-background/30 p-8 text-center text-sm text-muted-foreground">
                      Upload an image or start the camera to decode a QR code.
                    </div>
                  )}

                  <p className="text-xs text-muted-foreground">
                    Scanning is performed 100% locally in your browser.
                  </p>
                </div>
              </Card>
            </div>

            <Card className="border-border/60 bg-card/60 p-6 backdrop-blur md:p-8">
              <div className="space-y-5">
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div>
                    <h2 className="text-lg font-semibold flex items-center gap-2">
                      <Layers className="h-4 w-4 text-primary" /> Bulk scan
                    </h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Upload many QR images at once. Get a ZIP with CSV + text exports.
                    </p>
                  </div>
                  <Button
                    onClick={() => bulkScanInputRef.current?.click()}
                    disabled={bulkScanBusy}
                    className="h-11 gap-2"
                  >
                    {bulkScanBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                    {bulkScanBusy ? `Scanning ${bulkScanProgress}%` : "Choose images"}
                  </Button>
                  <input
                    ref={bulkScanInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => handleBulkScan(e.target.files)}
                  />
                </div>

                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleBulkScan(e.dataTransfer.files);
                  }}
                  onClick={() => !bulkScanBusy && bulkScanInputRef.current?.click()}
                  className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border bg-background/40 p-8 text-center transition-colors hover:border-primary/60 hover:bg-background/60"
                >
                  <Layers className="h-8 w-8 text-muted-foreground" />
                  <p className="text-sm font-medium">Drop multiple QR images here</p>
                  <p className="text-xs text-muted-foreground">Up to 500 files · PNG, JPEG, WEBP</p>
                </div>

                {bulkScanBusy && (
                  <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                    <div className="h-full bg-primary transition-all" style={{ width: `${bulkScanProgress}%` }} />
                  </div>
                )}

                {bulkScanResults.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>
                        {bulkScanResults.filter((r) => r.status === "ok").length}/{bulkScanResults.length} decoded
                      </span>
                      <span>ZIP downloaded</span>
                    </div>
                    <div className="max-h-80 overflow-auto rounded-lg border border-border bg-background/40 divide-y divide-border">
                      {bulkScanResults.map((r, i) => (
                        <div key={i} className="flex items-start gap-3 p-3 text-xs">
                          {r.thumb ? (
                            <img src={r.thumb} alt={r.file} className="h-12 w-12 shrink-0 rounded border border-border object-cover" />
                          ) : (
                            <div className="h-12 w-12 shrink-0 rounded border border-border bg-muted" />
                          )}
                          <span
                            className={`mt-1 inline-block h-2 w-2 shrink-0 rounded-full ${
                              r.status === "ok" ? "bg-primary" : "bg-destructive"
                            }`}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="font-mono truncate">{r.file}</div>
                            <div className={`mt-0.5 break-all ${r.status === "ok" ? "text-foreground" : "text-muted-foreground italic"}`}>
                              {r.status === "ok" ? r.data : "No QR detected"}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </Card>

            <Card className="border-border/60 bg-card/60 p-6 backdrop-blur md:p-8">
              <div className="space-y-5">
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div>
                    <h2 className="text-lg font-semibold flex items-center gap-2">
                      <ScanLine className="h-4 w-4 text-primary" /> Past scans
                    </h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Last {HISTORY_LIMIT} scans, stored locally in your browser.
                    </p>
                  </div>
                  {history.length > 0 && (
                    <Button variant="outline" size="sm" onClick={clearHistory} className="gap-2">
                      <X className="h-4 w-4" /> Clear history
                    </Button>
                  )}
                </div>

                {history.length === 0 ? (
                  <p className="text-sm text-muted-foreground italic">No scans yet.</p>
                ) : (
                  <div className="max-h-96 overflow-auto rounded-lg border border-border bg-background/40 divide-y divide-border">
                    {history.map((h) => (
                      <div key={h.id} className="flex items-start gap-3 p-3 text-xs">
                        {h.thumb ? (
                          <img src={h.thumb} alt={h.file} className="h-12 w-12 shrink-0 rounded border border-border object-cover" />
                        ) : (
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded border border-border bg-muted">
                            <Camera className="h-4 w-4 text-muted-foreground" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 text-muted-foreground">
                            <span className={`inline-block h-2 w-2 rounded-full ${h.status === "ok" ? "bg-primary" : "bg-destructive"}`} />
                            <span className="font-mono truncate">{h.file}</span>
                            <span className="ml-auto shrink-0">{new Date(h.at).toLocaleString()}</span>
                          </div>
                          <div className={`mt-1 break-all ${h.status === "ok" ? "text-foreground" : "text-muted-foreground italic"}`}>
                            {h.status === "ok" ? h.data : "No QR detected"}
                          </div>
                          {h.status === "ok" && (
                            <div className="mt-2 flex gap-2">
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 gap-1 text-xs"
                                onClick={() => { navigator.clipboard.writeText(h.data); toast({ title: "Copied" }); }}
                              >
                                <Copy className="h-3 w-3" /> Copy
                              </Button>
                              {isUrl(h.data) && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 gap-1 text-xs"
                                  asChild
                                >
                                  <a href={h.data} target="_blank" rel="noopener noreferrer">
                                    <ExternalLink className="h-3 w-3" /> Open
                                  </a>
                                </Button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </Card>
          </TabsContent>

          <TabsContent value="hosting" className="mt-6">
            <FileHostingWorkspace qrConfig={qrConfig} onCustomizeQr={handleCustomizeHostedQr} />
          </TabsContent>
        </Tabs>

        <footer className="mt-12 flex items-center justify-center gap-2.5 text-xs text-muted-foreground">
          <img
            src="/assets/aistudio/QRForge_square_4add6a68.png"
            alt="QR Forge"
            className="h-5 w-5 rounded object-cover"
          />
          <span>QR Forge · QR generation runs locally; hosted designs are stored privately in the cloud.</span>
        </footer>
      </div>
    </main>
  );
};

export default Index;
