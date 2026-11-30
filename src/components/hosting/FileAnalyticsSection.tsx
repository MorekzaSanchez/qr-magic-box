import { useCallback, useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity,
  BarChart3,
  Download,
  ExternalLink,
  Eye,
  FileText,
  QrCode,
  RefreshCw,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { fetchHostedAnalytics } from "@/lib/hostedFilesApi";
import { formatBytes } from "@/lib/fileValidation";
import type { AnalyticsResponse } from "@/types/hostedFiles";

export function FileAnalyticsSection({ refreshSignal }: { refreshSignal: number }) {
  const { getIdToken } = useAuth();
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetchHostedAnalytics(token);
      setData(res);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not load analytics.");
    } finally {
      setLoading(false);
    }
  }, [getIdToken]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics, refreshSignal]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Card key={i} className="border-border/60 bg-card/60 p-5">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="mt-3 h-8 w-16" />
            </Card>
          ))}
        </div>
        <Card className="border-border/60 bg-card/60 p-6">
          <Skeleton className="h-64 w-full" />
        </Card>
      </div>
    );
  }

  if (error || !data) {
    return (
      <Card className="border-border/60 bg-card/60 p-8 text-center">
        <p className="text-sm text-destructive">{error || "Analytics unavailable."}</p>
        <Button variant="outline" size="sm" onClick={loadAnalytics} className="mt-4">
          Retry
        </Button>
      </Card>
    );
  }

  const { summary, mostViewed, recentActivity, timeline } = data;
  const hasTimelineEvents = timeline.some((d) => d.views > 0 || d.downloads > 0 || d.qrScans > 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">File Analytics</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Real-time view, download, and QR scan tracking across your hosted designs.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={loadAnalytics} className="gap-1.5">
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      {/* KPI Summary Row */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-border/60 bg-card/60 p-5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Hosted Designs</span>
            <FileText className="h-4 w-4 text-primary" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums">{summary.totalFiles}</p>
          <p className="mt-1 text-xs text-muted-foreground tabular-nums">
            {formatBytes(summary.totalStorageBytes)} stored
          </p>
        </Card>

        <Card className="border-border/60 bg-card/60 p-5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Total File Views</span>
            <Eye className="h-4 w-4 text-primary" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums">{summary.totalViews}</p>
          <p className="mt-1 text-xs text-muted-foreground">Public & owner viewer loads</p>
        </Card>

        <Card className="border-border/60 bg-card/60 p-5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Total Downloads</span>
            <Download className="h-4 w-4 text-primary" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums">{summary.totalDownloads}</p>
          <p className="mt-1 text-xs text-muted-foreground">Original file downloads</p>
        </Card>

        <Card className="border-border/60 bg-card/60 p-5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>QR Code Scans</span>
            <QrCode className="h-4 w-4 text-primary" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums">{summary.totalQrScans}</p>
          <p className="mt-1 text-xs text-muted-foreground">Tracked QR referrals</p>
        </Card>
      </div>

      {/* Views Over Time Chart */}
      <Card className="border-border/60 bg-card/60 p-6">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-primary" /> Views & Downloads Over Time
            </h3>
            <p className="text-xs text-muted-foreground">Last 14 days (UTC)</p>
          </div>
        </div>

        {hasTimelineEvents ? (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={timeline} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <defs>
                  <linearGradient id="viewsGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0afba1" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#0afba1" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="dlGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#c084fc" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#c084fc" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
                <XAxis
                  dataKey="date"
                  tick={{ fill: "#94a3b8", fontSize: 11 }}
                  tickFormatter={(v: string) => v.slice(5)}
                />
                <YAxis allowDecimals={false} tick={{ fill: "#94a3b8", fontSize: 11 }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#0f1419",
                    borderColor: "#1e293b",
                    borderRadius: "8px",
                    fontSize: "12px",
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="views"
                  name="Views"
                  stroke="#0afba1"
                  fill="url(#viewsGrad)"
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="downloads"
                  name="Downloads"
                  stroke="#c084fc"
                  fill="url(#dlGrad)"
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="flex h-48 items-center justify-center rounded-lg border border-dashed border-border/60 text-sm text-muted-foreground">
            No view or download events recorded in the last 14 days yet. Share a hosted link to start tracking.
          </div>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Most Viewed Designs */}
        <Card className="border-border/60 bg-card/60 p-6">
          <h3 className="text-base font-semibold">Most Viewed Designs</h3>
          {mostViewed.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">No hosted designs uploaded yet.</p>
          ) : (
            <div className="mt-4 divide-y divide-border/60">
              {mostViewed.map((f) => (
                <div key={f.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                  <div className="min-w-0">
                    <a
                      href={`/file/${f.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1.5 font-medium hover:text-primary"
                    >
                      <span className="truncate">{f.title}</span>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                    </a>
                    <p className="truncate font-mono text-xs text-muted-foreground">
                      {f.originalFilename}
                    </p>
                  </div>
                  <div className="shrink-0 text-right text-xs text-muted-foreground tabular-nums">
                    <div>{f.viewCount} views</div>
                    <div>{f.downloadCount} downloads</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Recent Activity */}
        <Card className="border-border/60 bg-card/60 p-6">
          <h3 className="flex items-center gap-2 text-base font-semibold">
            <Activity className="h-4 w-4 text-primary" /> Recent Activity
          </h3>
          {recentActivity.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">
              No viewer or download activity recorded yet.
            </p>
          ) : (
            <div className="mt-4 divide-y divide-border/60">
              {recentActivity.map((ev) => (
                <div key={ev.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                  <div className="min-w-0">
                    <span className="font-medium text-foreground">{ev.fileTitle}</span>
                    <span className="mx-1.5 text-muted-foreground">·</span>
                    <span className="text-primary">
                      {ev.eventType === "view"
                        ? "Viewed"
                        : ev.eventType === "download"
                        ? "Downloaded"
                        : "QR Scanned"}
                    </span>
                  </div>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {new Date(ev.createdAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
