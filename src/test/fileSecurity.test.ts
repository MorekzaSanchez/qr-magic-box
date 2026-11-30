import { describe, expect, it } from "vitest";
import { validateAndPrepareUpload, sanitizeSvgContent } from "../server/fileSecurity";
import { formatBytes, getFileExtension, isValidUuid } from "../lib/fileValidation";

describe("File validation & security", () => {
  it("accepts valid PNG magic bytes", () => {
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const res = validateAndPrepareUpload({
      originalname: "poster.png",
      mimetype: "image/png",
      buffer: pngHeader,
      maxUploadBytes: 20 * 1024 * 1024,
    });
    expect(res.extension).toBe("png");
    expect(res.mimeType).toBe("image/png");
    expect(res.sha256).toHaveLength(64);
  });

  it("accepts valid PDF magic bytes", () => {
    const pdfBuf = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF", "latin1");
    const res = validateAndPrepareUpload({
      originalname: "menu.pdf",
      mimetype: "application/pdf",
      buffer: pdfBuf,
      maxUploadBytes: 20 * 1024 * 1024,
    });
    expect(res.extension).toBe("pdf");
    expect(res.mimeType).toBe("application/pdf");
  });

  it("rejects disguised executables renamed to .png", () => {
    const exeBuf = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
    expect(() =>
      validateAndPrepareUpload({
        originalname: "malicious.png",
        mimetype: "image/png",
        buffer: exeBuf,
        maxUploadBytes: 20 * 1024 * 1024,
      }),
    ).toThrow(/Executable/i);
  });

  it("sanitizes unsafe scripts and event handlers from SVG", () => {
    const dirtySvg = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><rect width="10" height="10" onclick="steal()"/><a href="javascript:alert(3)"><text>Hi</text></a></svg>`;
    const clean = sanitizeSvgContent(dirtySvg);
    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("onload=");
    expect(clean).not.toContain("onclick=");
    expect(clean).not.toContain("javascript:");
    expect(clean).toContain("<rect");
  });

  it("formats bytes and validates UUIDs cleanly", () => {
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(getFileExtension("brochure.v2.PDF")).toBe("pdf");
    expect(isValidUuid("550e8400-e29b-41d4-a716-446655440000")).toBe(true);
    expect(isValidUuid("not-a-uuid")).toBe(false);
  });
});
