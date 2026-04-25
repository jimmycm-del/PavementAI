"use client";

import { useQuery } from "@tanstack/react-query";
import { getReport, getFrames, ReportData, FrameDetection } from "@/lib/pavement-api";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SeverityBadge, DamageTypeBadge } from "@/components/pavement/badges";
import {
  DamageStats,
  DamageStatsPie,
  SeverityBarChart,
} from "@/components/pavement/damage-stats";
import {
  FrameCard,
} from "@/components/pavement/frame-card";
import ReactMarkdown from "react-markdown";
import {
  ArrowLeft,
  Download,
  Share2,
  FileText,
  Clock,
  Film,
  CheckCircle,
  AlertTriangle,
  Loader2,
} from "lucide-react";

interface ReportDetailProps {
  sessionId: string;
  onBack: () => void;
}

export function ReportDetail({ sessionId, onBack }: ReportDetailProps) {
  const {
    data: report,
    isLoading: reportLoading,
    error: reportError,
  } = useQuery<ReportData>({
    queryKey: ["report", sessionId],
    queryFn: () => getReport(sessionId),
    enabled: !!sessionId,
  });

  const {
    data: framesData,
    isLoading: framesLoading,
  } = useQuery<{ frames: FrameDetection[] }>({
    queryKey: ["frames", sessionId],
    queryFn: () => getFrames(sessionId),
    enabled: !!sessionId,
  });

  const frames = framesData?.frames || [];

  const handleExportPDF = () => {
    window.print();
  };

  const handleShare = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
    } catch {
      // fallback
    }
  };

  if (reportLoading) {
    return (
      <div className="flex flex-col items-center justify-center py-20">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground mb-4" />
        <p className="text-sm text-muted-foreground">Cargando reporte...</p>
      </div>
    );
  }

  if (reportError || !report) {
    return (
      <div className="flex flex-col items-center justify-center py-20">
        <AlertTriangle className="w-8 h-8 text-red-500 mb-4" />
        <p className="text-sm text-muted-foreground">
          No se pudo cargar el reporte
        </p>
        <Button variant="outline" size="sm" className="mt-4" onClick={onBack}>
          <ArrowLeft className="w-4 h-4 mr-1" />
          Volver
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6 print:space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between print:hidden">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft className="w-4 h-4 mr-1" />
            Volver
          </Button>
          <div>
            <h1 className="text-xl font-bold text-foreground">
              Reporte de Inspección
            </h1>
            <p className="text-xs text-muted-foreground">
              Sesión: {sessionId.slice(0, 8)}... ·{" "}
              {new Date(report.created_at).toLocaleString("es-MX")}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleShare}>
            <Share2 className="w-4 h-4 mr-1" />
            Compartir
          </Button>
          <Button variant="outline" size="sm" onClick={handleExportPDF}>
            <Download className="w-4 h-4 mr-1" />
            Exportar PDF
          </Button>
        </div>
      </div>

      {/* Stats Summary */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 print:grid-cols-4">
        <Card>
          <CardContent className="p-3 text-center">
            <Film className="w-5 h-5 mx-auto mb-1 text-blue-500" />
            <p className="text-lg font-bold">{report.total_frames_analyzed}</p>
            <p className="text-[10px] text-muted-foreground">Frames Analizados</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3 text-center">
            <AlertTriangle className="w-5 h-5 mx-auto mb-1 text-orange-500" />
            <p className="text-lg font-bold text-orange-600">
              {report.frames_with_damage}
            </p>
            <p className="text-[10px] text-muted-foreground">Frames con Daño</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3 text-center">
            <CheckCircle className="w-5 h-5 mx-auto mb-1 text-emerald-500" />
            <p className="text-lg font-bold">
              {report.total_frames_analyzed - report.frames_with_damage}
            </p>
            <p className="text-[10px] text-muted-foreground">Frames Sin Daño</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3 text-center">
            <FileText className="w-5 h-5 mx-auto mb-1 text-violet-500" />
            <p className="text-lg font-bold">
              {Object.values(report.damages_by_type).reduce((a, b) => a + b, 0)}
            </p>
            <p className="text-[10px] text-muted-foreground">Total Detecciones</p>
          </CardContent>
        </Card>
      </div>

      {/* Charts and Report */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Charts */}
        <div className="lg:col-span-1 space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Por Tipo de Daño</CardTitle>
            </CardHeader>
            <CardContent>
              <DamageStatsPie damagesByType={report.damages_by_type} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Por Severidad</CardTitle>
            </CardHeader>
            <CardContent>
              <SeverityBarChart
                damagesBySeverity={report.damages_by_severity}
              />
            </CardContent>
          </Card>
        </div>

        {/* Report Markdown */}
        <Card className="lg:col-span-2 print:col-span-1">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <FileText className="w-4 h-4" />
              Reporte Ejecutivo
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="prose prose-sm max-w-none dark:prose-invert">
              <ReactMarkdown>{report.markdown_text}</ReactMarkdown>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Frame Gallery */}
      {frames.length > 0 && (
        <Card className="print:hidden">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">
              Galería de Frames ({frames.length})
            </CardTitle>
            <CardDescription>
              Frames con anotaciones de severidad por color
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
              {frames.map((frame) => (
                <FrameCard
                  key={frame.id}
                  frameIdx={frame.frame_idx}
                  timestamp={frame.timestamp_sec}
                  detections={frame.detections}
                  conditionGeneral={frame.condition_general}
                  thumbnailB64={frame.frame_thumbnail_b64}
                  error={frame.error}
                  requiresImmediateAttention={
                    frame.requires_immediate_attention
                  }
                />
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
