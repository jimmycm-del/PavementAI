"use client";

import { useState, useCallback, useRef } from "react";
import { uploadVideo, SessionCreateResponse } from "@/lib/pavement-api";
import { useSSESession } from "@/hooks/useSSESession";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { SeverityBadge, DamageTypeBadge } from "@/components/pavement/badges";
import { FrameCard } from "@/components/pavement/frame-card";
import {
  Upload,
  Play,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  Video,
  X,
  FileVideo,
  Clock,
  Zap,
  Eye,
} from "lucide-react";

interface InspectorProps {
  onViewReport: (sessionId: string) => void;
}

export function Inspector({ onViewReport }: InspectorProps) {
  const [file, setFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const sse = useSSESession(analyzing ? sessionId : null);

  const handleFileSelect = useCallback(
    (selectedFile: File) => {
      const validTypes = [
        "video/mp4",
        "video/quicktime",
        "video/x-msvideo",
        "video/avi",
      ];
      const validExts = [".mp4", ".mov", ".avi"];
      const ext = `.${selectedFile.name.split(".").pop()?.toLowerCase()}`;

      if (!validTypes.includes(selectedFile.type) && !validExts.includes(ext)) {
        setError("Formato no soportado. Use .mp4, .mov o .avi");
        return;
      }

      if (selectedFile.size > 500 * 1024 * 1024) {
        setError("El archivo es muy grande. Máximo 500MB");
        return;
      }

      setFile(selectedFile);
      setError(null);
      if (videoUrl) URL.revokeObjectURL(videoUrl);
      setVideoUrl(URL.createObjectURL(selectedFile));
    },
    [videoUrl]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const droppedFile = e.dataTransfer.files[0];
      if (droppedFile) handleFileSelect(droppedFile);
    },
    [handleFileSelect]
  );

  const handleUploadAndAnalyze = async () => {
    if (!file) return;

    setUploading(true);
    setError(null);

    try {
      const result: SessionCreateResponse = await uploadVideo(file);
      setSessionId(result.session_id);
      setUploading(false);
      setAnalyzing(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al subir video");
      setUploading(false);
    }
  };

  const reset = () => {
    setFile(null);
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setVideoUrl(null);
    setSessionId(null);
    setUploading(false);
    setAnalyzing(false);
    setError(null);
  };

  // Show analysis in progress
  if (analyzing && sessionId) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-foreground">
              Análisis en Progreso
            </h1>
            <p className="text-sm text-muted-foreground">
              Sesión: {sessionId.slice(0, 8)}...
            </p>
          </div>
          {sse.completed && (
            <Button onClick={() => onViewReport(sessionId)}>
              <Eye className="w-4 h-4 mr-1" />
              Ver Reporte Completo
            </Button>
          )}
        </div>

        {/* Progress */}
        <Card>
          <CardContent className="p-6">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  {sse.completed ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                  ) : (
                    <Loader2 className="w-5 h-5 text-blue-500 animate-spin" />
                  )}
                  <span className="text-sm font-medium">
                    {sse.completed
                      ? "Análisis Completado"
                      : sse.statusMessage || "Procesando..."}
                  </span>
                </div>
                <span className="text-sm text-muted-foreground">
                  {sse.progress}%
                </span>
              </div>
              <Progress value={sse.progress} className="h-2" />
              <div className="grid grid-cols-3 gap-4 text-center">
                <div>
                  <p className="text-lg font-bold text-foreground">
                    {sse.framesProcessed}/{sse.totalFrames}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Frames Procesados
                  </p>
                </div>
                <div>
                  <p className="text-lg font-bold text-orange-600">
                    {sse.totalDamages}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Daños Detectados
                  </p>
                </div>
                <div>
                  <p className="text-lg font-bold text-red-600">
                    {sse.criticalCount}
                  </p>
                  <p className="text-xs text-muted-foreground">Daños Críticos</p>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Real-time frame feed */}
        {sse.frameEvents.length > 0 && (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">
                Detecciones en Tiempo Real
              </CardTitle>
              <CardDescription>
                Últimos frames analizados con IA
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 max-h-96 overflow-y-auto">
                {sse.frameEvents.map((event, i) => (
                  <div key={i} className="text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">
                        Frame #{event.frame_idx}
                      </span>
                      <span className="text-muted-foreground">
                        {event.timestamp?.toFixed(1)}s
                      </span>
                    </div>
                    {event.type === "frame_error" ? (
                      <div className="p-2 bg-red-50 rounded text-red-600 text-[10px]">
                        Error en análisis
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {event.detections && event.detections.length > 0 ? (
                          event.detections.map((d, j) => (
                            <div key={j} className="flex flex-col gap-0.5">
                              <DamageTypeBadge tipo={d.tipo} />
                              <SeverityBadge severity={d.severidad} />
                            </div>
                          ))
                        ) : (
                          <span className="text-emerald-600 text-[10px]">
                            Sin daños
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Error */}
        {sse.error && (
          <Card className="border-red-300">
            <CardContent className="p-4">
              <div className="flex items-center gap-2 text-red-600">
                <AlertTriangle className="w-5 h-5" />
                <p className="text-sm">{sse.error}</p>
              </div>
            </CardContent>
          </Card>
        )}

        {sse.completed && (
          <div className="flex justify-center">
            <Button variant="outline" onClick={reset}>
              <X className="w-4 h-4 mr-1" />
              Nueva Inspección
            </Button>
          </div>
        )}
      </div>
    );
  }

  // Upload view
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">
          Nueva Inspección de Pavimento
        </h1>
        <p className="text-sm text-muted-foreground">
          Sube un video para análisis con IA — NVIDIA NIM VLM
        </p>
      </div>

      {/* Drop Zone */}
      {!file ? (
        <Card
          className={`border-2 border-dashed transition-colors cursor-pointer ${
            dragOver
              ? "border-primary bg-primary/5"
              : "border-muted-foreground/25 hover:border-muted-foreground/50"
          }`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
        >
          <CardContent className="p-12 flex flex-col items-center justify-center text-center">
            <Upload className="w-12 h-12 text-muted-foreground/50 mb-4" />
            <p className="text-lg font-medium text-foreground mb-1">
              Arrastra tu video aquí
            </p>
            <p className="text-sm text-muted-foreground mb-4">
              o haz click para seleccionar archivo
            </p>
            <div className="flex items-center gap-4 text-xs text-muted-foreground">
              <span className="flex items-center gap-1">
                <FileVideo className="w-3 h-3" />
                .mp4, .mov, .avi
              </span>
              <span className="flex items-center gap-1">
                <Clock className="w-3 h-3" />
                Máx 10 min
              </span>
              <span className="flex items-center gap-1">
                <Zap className="w-3 h-3" />
                Máx 500MB
              </span>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".mp4,.mov,.avi"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFileSelect(f);
              }}
            />
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {/* Video Preview */}
          <Card>
            <CardContent className="p-4">
              <div className="flex items-start gap-4">
                <div className="flex-1">
                  {videoUrl && (
                    <video
                      src={videoUrl}
                      controls
                      className="w-full max-h-64 rounded-lg bg-black"
                    />
                  )}
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={reset}
                  className="flex-shrink-0"
                >
                  <X className="w-4 h-4" />
                </Button>
              </div>
              <div className="mt-3 flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium">{file.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {(file.size / (1024 * 1024)).toFixed(1)} MB
                  </p>
                </div>
                <Button
                  onClick={handleUploadAndAnalyze}
                  disabled={uploading}
                  size="sm"
                >
                  {uploading ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-1 animate-spin" />
                      Subiendo...
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4 mr-1" />
                      Iniciar Análisis con IA
                    </>
                  )}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Info Card */}
          <Card className="border-dashed">
            <CardContent className="p-4">
              <div className="flex items-start gap-3">
                <Video className="w-5 h-5 text-muted-foreground flex-shrink-0 mt-0.5" />
                <div className="text-xs text-muted-foreground space-y-1">
                  <p>
                    <strong>Proceso:</strong> El video será procesado por el
                    modelo VLM (Llama-3.2-11b-Vision) de NVIDIA NIM para detectar daños
                    en el pavimento frame por frame.
                  </p>
                  <p>
                    <strong>Tiempo estimado:</strong> ~1-3 minutos para un video
                    de 30 segundos (depende de la carga de la API).
                  </p>
                  <p>
                    <strong>Resultado:</strong> Al finalizar, se generará un
                    reporte ejecutivo con Llama-3.3-70b con recomendaciones
                    técnicas y estimados de costo.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Error */}
      {error && (
        <Card className="border-red-300">
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-red-600">
              <AlertTriangle className="w-5 h-5" />
              <p className="text-sm">{error}</p>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
