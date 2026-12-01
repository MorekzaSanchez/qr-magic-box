import QRCode from "qrcode";
import jsPDF from "jspdf";

export type ECLevel = "L" | "M" | "Q" | "H";
export type QrModuleStyle = "square" | "rounded" | "dots";
export type QrEyeStyle = "square" | "rounded" | "circle";
export type LogoShape = "square" | "circle" | "rounded";
export type LogoBgMode = "match" | "custom" | "none";

export interface QrRenderConfig {
  size: number;
  margin: number;
  fgColor: string;
  bgColor: string;
  ecLevel: ECLevel;
  moduleStyle?: QrModuleStyle;
  eyeStyle?: QrEyeStyle;
  logoDataUrl?: string;
  logoSize?: number;
  logoPadding?: number;
  logoShape?: LogoShape;
  logoBgMode?: LogoBgMode;
  logoBgColor?: string;
}

export const DEFAULT_QR_CONFIG: QrRenderConfig = {
  size: 512,
  margin: 2,
  fgColor: "#0afba1",
  bgColor: "#0f1419",
  ecLevel: "H",
  moduleStyle: "square",
  eyeStyle: "square",
  logoDataUrl: "",
  logoSize: 20,
  logoPadding: 6,
  logoShape: "rounded",
  logoBgMode: "match",
  logoBgColor: "#ffffff",
};

function isFinderCell(r: number, c: number, count: number): boolean {
  const inTopLeft = r < 7 && c < 7;
  const inTopRight = r < 7 && c >= count - 7;
  const inBottomLeft = r >= count - 7 && c < 7;
  return inTopLeft || inTopRight || inBottomLeft;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawFinderEyeCanvas(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  cell: number,
  eyeStyle: QrEyeStyle,
  fgColor: string,
) {
  const outer = 7 * cell;
  const innerOffset = cell;
  const inner = 5 * cell;
  const dotOffset = 2 * cell;
  const dot = 3 * cell;

  ctx.save();
  ctx.fillStyle = fgColor;

  if (eyeStyle === "circle") {
    const cx = x + outer / 2;
    const cy = y + outer / 2;
    ctx.beginPath();
    ctx.arc(cx, cy, outer / 2, 0, Math.PI * 2);
    ctx.arc(cx, cy, inner / 2, 0, Math.PI * 2, true);
    ctx.fill("evenodd");

    ctx.beginPath();
    ctx.arc(cx, cy, dot / 2, 0, Math.PI * 2);
    ctx.fill();
  } else if (eyeStyle === "rounded") {
    const outerR = cell * 1.6;
    const innerR = cell * 1.1;
    const dotR = cell * 0.85;

    ctx.beginPath();
    drawRoundedRectPath(ctx, x, y, outer, outer, outerR);
    ctx.fill();

    ctx.globalCompositeOperation = "destination-out";
    // Use punch-out only if transparent; otherwise fill inner with cutout via path evenodd:
    ctx.globalCompositeOperation = "source-over";
    ctx.beginPath();
    ctx.moveTo(x + outerR, y);
    ctx.arcTo(x + outer, y, x + outer, y + outer, outerR);
    ctx.arcTo(x + outer, y + outer, x, y + outer, outerR);
    ctx.arcTo(x, y + outer, x, y, outerR);
    ctx.arcTo(x, y, x + outer, y, outerR);
    ctx.closePath();
    // Counter-clockwise inner rounded rect for evenodd cutout
    const ix = x + innerOffset;
    const iy = y + innerOffset;
    ctx.moveTo(ix + innerR, iy);
    ctx.arcTo(ix, iy, ix, iy + inner, innerR);
    ctx.arcTo(ix, iy + inner, ix + inner, iy + inner, innerR);
    ctx.arcTo(ix + inner, iy + inner, ix + inner, iy, innerR);
    ctx.arcTo(ix + inner, iy, ix, iy, innerR);
    ctx.closePath();
    ctx.fill("evenodd");

    drawRoundedRectPath(ctx, x + dotOffset, y + dotOffset, dot, dot, dotR);
    ctx.fill();
  } else {
    ctx.fillRect(x, y, outer, cell);
    ctx.fillRect(x, y + outer - cell, outer, cell);
    ctx.fillRect(x, y, cell, outer);
    ctx.fillRect(x + outer - cell, y, cell, outer);
    ctx.fillRect(x + dotOffset, y + dotOffset, dot, dot);
  }
  ctx.restore();
}

export const drawImageHighQuality = (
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

async function loadLogoImage(logoDataUrl?: string): Promise<HTMLImageElement | null> {
  if (!logoDataUrl) return null;
  return new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = logoDataUrl;
  });
}

export async function drawLogoOnCanvas(
  canvas: HTMLCanvasElement,
  config: QrRenderConfig,
  transparent: boolean,
) {
  if (!config.logoDataUrl) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const img = await loadLogoImage(config.logoDataUrl);
  if (!img || !img.naturalWidth || !img.naturalHeight) return;

  const W = canvas.width;
  const logoSize = config.logoSize ?? 20;
  const logoPadding = config.logoPadding ?? 6;
  const logoShape = config.logoShape ?? "rounded";
  const logoBgMode = config.logoBgMode ?? "match";
  const logoBgColor = config.logoBgColor ?? "#ffffff";

  const target = Math.round((logoSize / 100) * W);
  const pad = Math.round((logoPadding / 100) * W);
  const x = (W - target) / 2;
  const y = (W - target) / 2;
  ctx.save();
  if (logoBgMode !== "none") {
    ctx.fillStyle =
      logoBgMode === "custom"
        ? logoBgColor
        : transparent
        ? "rgba(255,255,255,1)"
        : config.bgColor;
    if (logoShape === "circle") {
      ctx.beginPath();
      ctx.arc(W / 2, W / 2, target / 2 + pad, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(W / 2, W / 2, target / 2, 0, Math.PI * 2);
      ctx.clip();
    } else if (logoShape === "rounded") {
      const r = Math.round(target * 0.18);
      drawRoundedRectPath(ctx, x - pad, y - pad, target + pad * 2, target + pad * 2, r);
      ctx.fill();
    } else {
      ctx.fillRect(x - pad, y - pad, target + pad * 2, target + pad * 2);
    }
  }
  const ratio = img.naturalWidth / img.naturalHeight;
  let dw = target;
  let dh = target;
  if (ratio > 1) dh = Math.max(1, Math.round(target / ratio));
  else if (ratio < 1) dw = Math.max(1, Math.round(target * ratio));
  const dx = Math.round((W - dw) / 2);
  const dy = Math.round((W - dh) / 2);
  drawImageHighQuality(ctx, img, dx, dy, dw, dh);
  ctx.restore();
}

export async function renderQrToCanvas(
  canvas: HTMLCanvasElement,
  text: string,
  config: QrRenderConfig,
  transparent = false,
) {
  const effectiveEc: ECLevel = config.logoDataUrl ? "H" : config.ecLevel;
  const moduleStyle = config.moduleStyle ?? "square";
  const eyeStyle = config.eyeStyle ?? "square";

  if (moduleStyle === "square" && eyeStyle === "square") {
    await QRCode.toCanvas(canvas, text, {
      errorCorrectionLevel: effectiveEc,
      margin: config.margin,
      width: config.size,
      color: {
        dark: config.fgColor,
        light: transparent ? "#0000" : config.bgColor,
      },
    });
    await drawLogoOnCanvas(canvas, config, transparent);
    return;
  }

  // Authoritative QRCode matrix with custom module & eye patterns
  const qr = QRCode.create(text, { errorCorrectionLevel: effectiveEc });
  const count = qr.modules.size;
  const totalModules = count + config.margin * 2;
  const width = config.size;
  canvas.width = width;
  canvas.height = width;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.clearRect(0, 0, width, width);
  if (!transparent) {
    ctx.fillStyle = config.bgColor;
    ctx.fillRect(0, 0, width, width);
  }

  const cell = width / totalModules;
  const offset = config.margin * cell;
  ctx.fillStyle = config.fgColor;

  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (isFinderCell(r, c, count)) continue;
      if (!qr.modules.get(r, c)) continue;
      const px = offset + c * cell;
      const py = offset + r * cell;
      if (moduleStyle === "dots") {
        ctx.beginPath();
        ctx.arc(px + cell / 2, py + cell / 2, cell * 0.42, 0, Math.PI * 2);
        ctx.fill();
      } else if (moduleStyle === "rounded") {
        const inset = cell * 0.06;
        drawRoundedRectPath(ctx, px + inset, py + inset, cell - inset * 2, cell - inset * 2, cell * 0.28);
        ctx.fill();
      } else {
        ctx.fillRect(px, py, Math.ceil(cell), Math.ceil(cell));
      }
    }
  }

  drawFinderEyeCanvas(ctx, offset, offset, cell, eyeStyle, config.fgColor);
  drawFinderEyeCanvas(ctx, offset + (count - 7) * cell, offset, cell, eyeStyle, config.fgColor);
  drawFinderEyeCanvas(ctx, offset, offset + (count - 7) * cell, cell, eyeStyle, config.fgColor);

  await drawLogoOnCanvas(canvas, config, transparent);
}

export async function renderQrToSvgString(text: string, config: QrRenderConfig): Promise<string> {
  const effectiveEc: ECLevel = config.logoDataUrl ? "H" : config.ecLevel;
  const moduleStyle = config.moduleStyle ?? "square";
  const eyeStyle = config.eyeStyle ?? "square";

  if (moduleStyle === "square" && eyeStyle === "square") {
    return QRCode.toString(text, {
      type: "svg",
      errorCorrectionLevel: effectiveEc,
      margin: config.margin,
      width: config.size,
      color: { dark: config.fgColor, light: config.bgColor },
    });
  }

  const qr = QRCode.create(text, { errorCorrectionLevel: effectiveEc });
  const count = qr.modules.size;
  const total = count + config.margin * 2;
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${config.size}" height="${config.size}" shape-rendering="geometricPrecision">`,
    `<rect width="${total}" height="${total}" fill="${config.bgColor}"/>`,
  ];

  const m = config.margin;
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (isFinderCell(r, c, count)) continue;
      if (!qr.modules.get(r, c)) continue;
      const x = m + c;
      const y = m + r;
      if (moduleStyle === "dots") {
        parts.push(`<circle cx="${x + 0.5}" cy="${y + 0.5}" r="0.42" fill="${config.fgColor}"/>`);
      } else if (moduleStyle === "rounded") {
        parts.push(
          `<rect x="${x + 0.06}" y="${y + 0.06}" width="0.88" height="0.88" rx="0.28" fill="${config.fgColor}"/>`,
        );
      } else {
        parts.push(`<rect x="${x}" y="${y}" width="1" height="1" fill="${config.fgColor}"/>`);
      }
    }
  }

  const renderEyeSvg = (ex: number, ey: number) => {
    if (eyeStyle === "circle") {
      const cx = ex + 3.5;
      const cy = ey + 3.5;
      return [
        `<path fill="${config.fgColor}" fill-rule="evenodd" d="M${cx},${cy - 3.5}A3.5,3.5 0 1,1 ${cx - 0.001},${cy - 3.5}ZM${cx},${cy - 2.5}A2.5,2.5 0 1,0 ${cx + 0.001},${cy - 2.5}Z"/>`,
        `<circle cx="${cx}" cy="${cy}" r="1.5" fill="${config.fgColor}"/>`,
      ].join("");
    }
    if (eyeStyle === "rounded") {
      return [
        `<rect x="${ex + 0.5}" y="${ey + 0.5}" width="6" height="6" rx="1.4" fill="none" stroke="${config.fgColor}" stroke-width="1"/>`,
        `<rect x="${ex + 2}" y="${ey + 2}" width="3" height="3" rx="0.8" fill="${config.fgColor}"/>`,
      ].join("");
    }
    return [
      `<rect x="${ex + 0.5}" y="${ey + 0.5}" width="6" height="6" fill="none" stroke="${config.fgColor}" stroke-width="1"/>`,
      `<rect x="${ex + 2}" y="${ey + 2}" width="3" height="3" fill="${config.fgColor}"/>`,
    ].join("");
  };

  parts.push(renderEyeSvg(m, m));
  parts.push(renderEyeSvg(m + count - 7, m));
  parts.push(renderEyeSvg(m, m + count - 7));
  parts.push("</svg>");
  return parts.join("");
}

export function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export async function renderQrToPngBlob(
  text: string,
  config: QrRenderConfig,
  transparent = false,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  await renderQrToCanvas(canvas, text, config, transparent);
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((b) => resolve(b), "image/png");
  });
  if (!blob) {
    throw new Error("Could not encode QR code image.");
  }
  return blob;
}

export async function exportQrAsPng(
  text: string,
  config: QrRenderConfig,
  transparent: boolean,
  filename = transparent ? "qrcode-transparent.png" : "qrcode.png",
) {
  const blob = await renderQrToPngBlob(text, config, transparent);
  triggerBlobDownload(blob, filename);
}

export type ShareQrResult = "shared" | "copied" | "downloaded" | "cancelled";

export interface ShareQrOptions {
  text: string;
  config: QrRenderConfig;
  transparent?: boolean;
  filename?: string;
  title?: string;
  shareText?: string;
}

export async function shareQrImage({
  text,
  config,
  transparent = false,
  filename = "qrcode.png",
  title = "QR Code",
  shareText,
}: ShareQrOptions): Promise<ShareQrResult> {
  const blob = await renderQrToPngBlob(text, config, transparent);
  const qrFile = new File([blob], filename, { type: "image/png" });

  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  if (nav && typeof nav.share === "function") {
    const canShareFiles =
      typeof nav.canShare !== "function" || nav.canShare({ files: [qrFile] });
    if (canShareFiles) {
      try {
        await nav.share({
          title,
          ...(shareText ? { text: shareText } : {}),
          files: [qrFile],
        });
        return "shared";
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === "AbortError") {
          return "cancelled";
        }
        // Fall through to clipboard / download fallback if file sharing is blocked (e.g. iframe policy)
      }
    }
  }

  if (
    nav?.clipboard &&
    typeof nav.clipboard.write === "function" &&
    typeof ClipboardItem !== "undefined"
  ) {
    try {
      await nav.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      return "copied";
    } catch {
      // Fall through to download fallback
    }
  }

  triggerBlobDownload(blob, filename);
  return "downloaded";
}

export async function exportQrAsJpeg(
  text: string,
  config: QrRenderConfig,
  filename = "qrcode.jpg",
) {
  const canvas = document.createElement("canvas");
  await renderQrToCanvas(canvas, text, config, false);
  await new Promise<void>((resolve) => {
    canvas.toBlob(
      (b) => {
        if (b) triggerBlobDownload(b, filename);
        resolve();
      },
      "image/jpeg",
      0.95,
    );
  });
}

export async function exportQrAsSvg(
  text: string,
  config: QrRenderConfig,
  filename = "qrcode.svg",
) {
  const svg = await renderQrToSvgString(text, config);
  triggerBlobDownload(new Blob([svg], { type: "image/svg+xml" }), filename);
}

export async function exportQrAsPdf(
  text: string,
  config: QrRenderConfig,
  filename = "qrcode.pdf",
) {
  const canvas = document.createElement("canvas");
  await renderQrToCanvas(canvas, text, { ...config, size: 1024 }, false);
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
  pdf.save(filename);
}
