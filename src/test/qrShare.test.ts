import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_QR_CONFIG, shareQrImage } from "@/lib/qrEngine";

describe("shareQrImage Web Share API integration", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mockCanvasPng() {
    const fakeBlob = new Blob(["fake-png"], { type: "image/png" });
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName.toLowerCase() === "canvas") {
        const canvas = el as HTMLCanvasElement;
        canvas.getContext = (() => ({
          clearRect: vi.fn(),
          fillRect: vi.fn(),
          drawImage: vi.fn(),
          putImageData: vi.fn(),
          createImageData: vi.fn(() => ({ data: new Uint8ClampedArray(16) })),
          save: vi.fn(),
          restore: vi.fn(),
          beginPath: vi.fn(),
          arc: vi.fn(),
          fill: vi.fn(),
          clip: vi.fn(),
          moveTo: vi.fn(),
          arcTo: vi.fn(),
          closePath: vi.fn(),
          fillStyle: "#000",
          imageSmoothingEnabled: true,
          imageSmoothingQuality: "high",
        })) as unknown as HTMLCanvasElement["getContext"];
        canvas.toBlob = ((cb: BlobCallback) => cb(fakeBlob)) as HTMLCanvasElement["toBlob"];
      }
      return el;
    });
  }

  it("uses navigator.share with a PNG File when supported", async () => {
    mockCanvasPng();
    const shareSpy = vi.fn().mockResolvedValue(undefined);
    const canShareSpy = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, "share", { value: shareSpy, configurable: true });
    Object.defineProperty(navigator, "canShare", { value: canShareSpy, configurable: true });

    const res = await shareQrImage({
      text: "https://qrforge.app",
      config: DEFAULT_QR_CONFIG,
      filename: "qrcode.png",
      title: "QR Forge QR Code",
    });

    expect(res).toBe("shared");
    expect(canShareSpy).toHaveBeenCalledTimes(1);
    expect(shareSpy).toHaveBeenCalledTimes(1);
    const arg = shareSpy.mock.calls[0][0] as { files?: File[]; title?: string };
    expect(arg.title).toBe("QR Forge QR Code");
    expect(arg.files?.[0]).toBeInstanceOf(File);
    expect(arg.files?.[0]?.name).toBe("qrcode.png");
    expect(arg.files?.[0]?.type).toBe("image/png");
  });

  it("returns cancelled cleanly when user dismisses native share sheet", async () => {
    mockCanvasPng();
    const abortErr = new DOMException("Share cancelled", "AbortError");
    Object.defineProperty(navigator, "share", {
      value: vi.fn().mockRejectedValue(abortErr),
      configurable: true,
    });
    Object.defineProperty(navigator, "canShare", {
      value: vi.fn().mockReturnValue(true),
      configurable: true,
    });

    const res = await shareQrImage({
      text: "https://qrforge.app",
      config: DEFAULT_QR_CONFIG,
    });
    expect(res).toBe("cancelled");
  });

  it("falls back to download when Web Share and ClipboardItem are unavailable", async () => {
    mockCanvasPng();
    Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
    Object.defineProperty(navigator, "canShare", { value: undefined, configurable: true });
    Object.defineProperty(navigator, "clipboard", { value: {}, configurable: true });
    const createUrlSpy = vi.fn().mockReturnValue("blob:mock");
    const revokeUrlSpy = vi.fn();
    Object.defineProperty(URL, "createObjectURL", { value: createUrlSpy, configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: revokeUrlSpy, configurable: true });

    const res = await shareQrImage({
      text: "https://qrforge.app",
      config: DEFAULT_QR_CONFIG,
      filename: "my-qr.png",
    });

    expect(res).toBe("downloaded");
    expect(createUrlSpy).toHaveBeenCalledTimes(1);
    expect(revokeUrlSpy).toHaveBeenCalledWith("blob:mock");
  });
});
