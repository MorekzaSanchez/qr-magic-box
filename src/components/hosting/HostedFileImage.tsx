import { useEffect, useState } from "react";
import { ImageIcon } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { getHostedContentUrl } from "@/lib/hostedFilesApi";
import type { HostedFileAttachment, HostedFileItem } from "@/types/hostedFiles";

interface HostedFileImageProps {
  file: HostedFileItem;
  item?: HostedFileAttachment;
  className?: string;
}

export function HostedFileImage({
  file,
  item,
  className = "h-full w-full object-cover",
}: HostedFileImageProps) {
  const { getIdToken } = useAuth();
  const targetItemId = item?.itemId;
  const targetAlt = item?.originalFilename || file.title;

  const [src, setSrc] = useState<string>(() =>
    file.visibility === "public"
      ? getHostedContentUrl(file.id, file.version, false, targetItemId)
      : "",
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setFailed(false);

    const contentUrl = getHostedContentUrl(file.id, file.version, false, targetItemId);
    if (file.visibility === "public") {
      setSrc(contentUrl);
      return;
    }

    (async () => {
      try {
        const token = await getIdToken();
        if (!token) {
          if (active) setFailed(true);
          return;
        }
        const res = await fetch(contentUrl, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
          if (active) setFailed(true);
          return;
        }
        const blob = await res.blob();
        objectUrl = URL.createObjectURL(blob);
        if (active) setSrc(objectUrl);
      } catch {
        if (active) setFailed(true);
      }
    })();

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file.id, file.version, file.visibility, targetItemId, getIdToken]);

  if (failed || !src) {
    return (
      <div className="flex h-full w-full items-center justify-center text-muted-foreground">
        <ImageIcon className="h-6 w-6" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={targetAlt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
