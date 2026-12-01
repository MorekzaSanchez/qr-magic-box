import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import {
  BarChart3,
  CloudUpload,
  FolderKanban,
  Loader2,
  LogIn,
  Settings,
  ShieldCheck,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { MAX_UPLOAD_LIMIT_MB, MIN_UPLOAD_LIMIT_MB } from "@/lib/fileValidation";
import { updateUploadLimit } from "@/lib/hostedFilesApi";
import type { QrRenderConfig } from "@/lib/qrEngine";
import { UploadDesignSection } from "./UploadDesignSection";
import { MyHostedFilesSection } from "./MyHostedFilesSection";
import { FileAnalyticsSection } from "./FileAnalyticsSection";

type HostingSection = "upload" | "files" | "analytics";

interface FileHostingWorkspaceProps {
  qrConfig: QrRenderConfig;
  onCustomizeQr: (url: string) => void;
}

export function FileHostingWorkspace({
  qrConfig,
  onCustomizeQr,
}: FileHostingWorkspaceProps) {
  const { user, loading, maxUploadSizeMb, setMaxUploadSizeMb, signInWithGoogle, getIdToken } =
    useAuth();
  const [section, setSection] = useState<HostingSection>("upload");
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftLimit, setDraftLimit] = useState(maxUploadSizeMb);
  const [savingSettings, setSavingSettings] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  const handleSignIn = async () => {
    setSigningIn(true);
    try {
      await signInWithGoogle();
      toast({ title: "Signed in", description: "You can now host and manage files." });
    } catch (e: unknown) {
      toast({
        title: "Sign in cancelled",
        description: e instanceof Error ? e.message : "Could not complete Google sign-in.",
        variant: "destructive",
      });
    } finally {
      setSigningIn(false);
    }
  };

  const openSettings = () => {
    setDraftLimit(maxUploadSizeMb);
    setSettingsOpen(true);
  };

  const handleSaveSettings = async () => {
    setSavingSettings(true);
    try {
      const token = await getIdToken();
      if (!token) return;
      const saved = await updateUploadLimit(token, draftLimit);
      setMaxUploadSizeMb(saved);
      setSettingsOpen(false);
      toast({
        title: "Upload limit updated",
        description: `Maximum upload size is now ${saved} MB per file.`,
      });
    } catch (e: unknown) {
      toast({
        title: "Failed to save settings",
        description: e instanceof Error ? e.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSavingSettings(false);
    }
  };

  if (loading) {
    return (
      <Card className="flex flex-col items-center justify-center gap-4 border-border/60 bg-card/60 p-12 text-center backdrop-blur">
        <div className="relative flex h-16 w-16 items-center justify-center">
          <div className="absolute -inset-1.5 animate-spin rounded-2xl border-2 border-primary/20 border-t-primary" />
          <img
            src="/assets/aistudio/QRForge_square_4add6a68.png"
            alt="QR Forge"
            className="h-14 w-14 rounded-xl border border-border/60 object-cover"
          />
        </div>
        <p className="text-sm text-muted-foreground">Checking account session…</p>
      </Card>
    );
  }

  if (!user) {
    return (
      <Card className="border-border/60 bg-card/60 p-8 text-center backdrop-blur md:p-12">
        <div className="mx-auto flex justify-center">
          <img
            src="/assets/aistudio/QRForge_square_4add6a68.png"
            alt="QR Forge"
            className="h-20 w-20 rounded-2xl border border-border/60 object-cover shadow-lg"
            style={{ boxShadow: "var(--shadow-glow)" }}
          />
        </div>
        <h2 className="mt-5 text-2xl font-bold">QR Forge File Hosting</h2>
        <p className="mx-auto mt-2 max-w-lg text-sm text-muted-foreground">
          Upload PNG, JPG, WEBP, GIF, SVG, or PDF designs to private cloud storage—even bundle
          multiple files into one File Host—replace or add files without changing printed QR codes,
          and track views.
        </p>
        <div className="mt-6 flex flex-col items-center gap-3">
          <Button onClick={handleSignIn} disabled={signingIn} size="lg" className="gap-2">
            {signingIn ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <LogIn className="h-4 w-4" />
            )}
            Sign in with Google to host designs
          </Button>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5 text-primary" />
            Public designs remain viewable by anyone without signing in.
          </p>
        </div>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-border/60 bg-card/60 p-1 backdrop-blur">
          <button
            type="button"
            onClick={() => setSection("upload")}
            className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
              section === "upload"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <CloudUpload className="h-4 w-4" /> Upload Design
          </button>
          <button
            type="button"
            onClick={() => setSection("files")}
            className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
              section === "files"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <FolderKanban className="h-4 w-4" /> My Hosted Files
          </button>
          <button
            type="button"
            onClick={() => setSection("analytics")}
            className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
              section === "analytics"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <BarChart3 className="h-4 w-4" /> File Analytics
          </button>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={openSettings}
          className="gap-2 whitespace-nowrap shrink-0"
        >
          <Settings className="h-4 w-4" />
          Upload limit: <span className="font-mono tabular-nums">{maxUploadSizeMb} MB</span>
        </Button>
      </div>

      {section === "upload" && (
        <UploadDesignSection
          qrConfig={qrConfig}
          onCustomizeQr={onCustomizeQr}
          onUploaded={() => setRefreshSignal((n) => n + 1)}
        />
      )}

      {section === "files" && (
        <MyHostedFilesSection
          refreshSignal={refreshSignal}
          qrConfig={qrConfig}
          onCustomizeQr={onCustomizeQr}
          onRequestUploadTab={() => setSection("upload")}
        />
      )}

      {section === "analytics" && <FileAnalyticsSection refreshSignal={refreshSignal} />}

      {/* Settings Dialog */}
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>File Hosting Settings</DialogTitle>
            <DialogDescription>
              Configure the maximum upload file size enforced for your account.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-3">
            <div className="flex items-center justify-between">
              <Label>Maximum upload size per file</Label>
              <span className="font-mono text-sm font-semibold tabular-nums text-primary">
                {draftLimit} MB
              </span>
            </div>
            <Slider
              value={[draftLimit]}
              min={MIN_UPLOAD_LIMIT_MB}
              max={MAX_UPLOAD_LIMIT_MB}
              step={1}
              onValueChange={(v) => setDraftLimit(v[0])}
            />
            <p className="text-xs text-muted-foreground">
              Allowed range: {MIN_UPLOAD_LIMIT_MB} MB – {MAX_UPLOAD_LIMIT_MB} MB (default 20 MB).
              Enforced on both upload validation and backend storage.
            </p>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setSettingsOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSaveSettings} disabled={savingSettings} className="gap-2">
              {savingSettings && <Loader2 className="h-4 w-4 animate-spin" />}
              Save limit
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
