"use client";

import { useState, useCallback, useRef } from "react";
import { uploadFrames, SessionCreateResponse } from "@/lib/pavement-api";
import { extractFrames, ExtractionProgress } from "@/lib/frame-extractor";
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
  RefreshCw,
  Camera,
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

  // Client-side extraction state
  const [extractionPhase, setExtractionPhase] = useState<
    "idle" | "extracting" | "uploading" | "done"
  >("idle");
  const [extractionProgress, setExtractionProgress] = useState(0);
  const [extractionMessage, setExtractionMessage] = useState("");

  const sse = useSSESession(analyzing ? sessionId : null);

  const handleFileSelect = useCallback(
    (selectedFile: File) => {
      const validTypes = [
        "video/mp4",
        "video/quicktime",
        "video/x-msvideo",
        "video/avi",
        "video/webm",
        "video/x-matroska",
      ];
      const validExts = [".mp4", ".mov", ".avi", ".mkv", ".webm"];
      const ext = `.${selectedFile.name.split(".").pop()?.toLowerCase()}`;

      if (!validTypes.includes(selectedFile.type) && !validExts.includes(ext)) {
        setError("Unsupported format. Use .mp4, .mov, .avi, .mkv or .webm");
        return;
      }

      if (selectedFile.size > 500 * 1024 * 1024) {
        setError("File too large. Max 500MB");
        return;
      }

      setFile(selectedFile);
      setError(null);
      setExtractionPhase("idle");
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
    setExtractionPhase("extracting");
    setExtractionProgress(0);
    setExtractionMessage("Loading video for frame extraction...");

    try {
      // ──────────────────────────────────────────────────
      // Step 1: Extract frames CLIENT-SIDE using HTML5 Video + Canvas
      // This avoids uploading the full video (162MB → ~6KB of frames)
      // ──────────────────────────────────────────────────
      const maxFrames = parseInt(process.env.NEXT_PUBLIC_MAX_FRAMES || "6");

      const { frames, metadata } = await extractFrames(file, maxFrames, (progress: ExtractionProgress) => {
        setExtractionProgress(progress.percent);
        setExtractionMessage(progress.message);
      });

      console.log(
        `[INSPECTOR] Extracted ${frames.length} frames from video (${metadata.durationSec.toFixed(1)}s, ${metadata.resolution})`
      );

      setExtractionPhase("uploading");
      setExtractionMessage(`Uploading ${frames.length} frames to server...`);
      setExtractionProgress(50);

      // ──────────────────────────────────────────────────
      // Step 2: Upload only the tiny frames (~6KB total)
      // ──────────────────────────────────────────────────
      const result: SessionCreateResponse = await uploadFrames(
        frames,
        metadata,
        file.name,
        file.size / (1024 * 1024)
      );

      console.log("[INSPECTOR] Frames upload complete, session:", result.session_id);

      setExtractionPhase("done");
      setExtractionMessage("Frames uploaded. Starting AI analysis...");
      setExtractionProgress(100);
      setSessionId(result.session_id);
      setUploading(false);
      setAnalyzing(true);
    } catch (err) {
      let errMsg = "Failed to process video. Please try again.";
      if (err instanceof Error) {
        errMsg = err.message;
      } else if (typeof err === "string") {
        errMsg = err;
      }

      // Try to extract a cleaner error message from JSON
      try {
        const parsed = JSON.parse(errMsg);
        errMsg = parsed.error || errMsg;
      } catch {
        // Not JSON, use the raw message
      }

      console.error("[INSPECTOR] Processing failed:", errMsg);
      setError(errMsg);
      setUploading(false);
      setExtractionPhase("idle");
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
    setExtractionPhase("idle");
    setExtractionProgress(0);
    setExtractionMessage("");
  };

  // Determine the phase label for the progress display
  const getPhaseLabel = () => {
    if (sse.completed) return "Analysis Complete";
    if (sse.error) return "Processing Error";
    if (sse.statusMessage) return sse.statusMessage;
    if (sse.progress <= 3) return "Loading frames for AI analysis...";
    if (sse.progress >= 90) return "Generating executive report...";
    if (sse.progress > 3) return "Analyzing frames with AI...";
    return "Processing...";
  };

  // Show analysis in progress
  if (analyzing && sessionId) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-foreground">
              Analysis in Progress
            </h1>
            <p className="text-sm text-muted-foreground">
              Session: {sessionId.slice(0, 8)}...
            </p>
          </div>
          {sse.completed && (
            <Button onClick={() => onViewReport(sessionId)}>
              <Eye className="w-4 h-4 mr-1" />
              View Full Report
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
                  ) : sse.error ? (
                    <AlertTriangle className="w-5 h-5 text-red-500" />
                  ) : (
                    <Loader2 className="w-5 h-5 text-blue-500 animate-spin" />
                  )}
                  <span className="text-sm font-medium">
                    {getPhaseLabel()}
                  </span>
                </div>
                <span className="text-sm font-mono text-muted-foreground">
                  {Math.max(0, sse.progress)}%
                </span>
              </div>
              <Progress
                value={Math.max(0, sse.progress)}
                className="h-2"
              />
              <div className="grid grid-cols-3 gap-4 text-center">
                <div>
                  <p className="text-lg font-bold text-foreground">
                    {sse.framesProcessed}/{sse.totalFrames || "—"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Frames Processed
                  </p>
                </div>
                <div>
                  <p className="text-lg font-bold text-orange-600">
                    {sse.totalDamages}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Damages Detected
                  </p>
                </div>
                <div>
                  <p className="text-lg font-bold text-red-600">
                    {sse.criticalCount}
                  </p>
                  <p className="text-xs text-muted-foreground">Critical Damages</p>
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
                Real-Time Detections
              </CardTitle>
              <CardDescription>
                Latest frames analyzed with AI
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
                    {event.error ? (
                      <div className="p-2 bg-red-50 rounded text-red-600 text-[10px]">
                        Analysis error
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {event.detections && event.detections.length > 0 ? (
                          event.detections.map((d, j) => (
                            <div key={j} className="flex flex-col gap-0.5">
                              <DamageTypeBadge type={d.type} tipo={d.type} />
                              <SeverityBadge severity={d.severity} />
                            </div>
                          ))
                        ) : (
                          <span className="text-emerald-600 text-[10px]">
                            No damage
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
              <div className="flex items-start gap-2 text-red-600">
                <AlertTriangle className="w-5 h-5 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-medium">Processing Error</p>
                  <p className="text-xs text-red-500 mt-1">{sse.error}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {sse.completed && (
          <div className="flex justify-center gap-3">
            <Button onClick={() => onViewReport(sessionId)}>
              <Eye className="w-4 h-4 mr-1" />
              View Full Report
            </Button>
            <Button variant="outline" onClick={reset}>
              <RefreshCw className="w-4 h-4 mr-1" />
              New Inspection
            </Button>
          </div>
        )}

        {sse.error && (
          <div className="flex justify-center">
            <Button variant="outline" onClick={reset}>
              <X className="w-4 h-4 mr-1" />
              Start Over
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
          New Pavement Inspection
        </h1>
        <p className="text-sm text-muted-foreground">
          Upload a video for AI analysis — frames are extracted in your browser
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
              Drag your video here
            </p>
            <p className="text-sm text-muted-foreground mb-4">
              or click to select a file
            </p>
            <div className="flex items-center gap-4 text-xs text-muted-foreground">
              <span className="flex items-center gap-1">
                <FileVideo className="w-3 h-3" />
                .mp4, .mov, .avi, .webm
              </span>
              <span className="flex items-center gap-1">
                <Clock className="w-3 h-3" />
                Max 10 min
              </span>
              <span className="flex items-center gap-1">
                <Zap className="w-3 h-3" />
                Max 500MB
              </span>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".mp4,.mov,.avi,.mkv,.webm"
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
                  disabled={uploading}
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
                      {extractionPhase === "extracting"
                        ? `Extracting... ${extractionProgress}%`
                        : extractionPhase === "uploading"
                        ? "Uploading frames..."
                        : "Processing..."}
                    </>
                  ) : (
                    <>
                      <Camera className="w-4 h-4 mr-1" />
                      Extract &amp; Analyze
                    </>
                  )}
                </Button>
              </div>

              {/* Extraction progress bar */}
              {uploading && (
                <div className="mt-3 space-y-1">
                  <Progress value={extractionProgress} className="h-1.5" />
                  <p className="text-xs text-muted-foreground text-center">
                    {extractionMessage}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Info Card */}
          <Card className="border-dashed">
            <CardContent className="p-4">
              <div className="flex items-start gap-3">
                <Camera className="w-5 h-5 text-muted-foreground flex-shrink-0 mt-0.5" />
                <div className="text-xs text-muted-foreground space-y-1">
                  <p>
                    <strong>How it works:</strong> Frames are extracted directly in your
                    browser — the video never leaves your device. Only tiny frame
                    images (~1-2KB each) are uploaded for AI analysis.
                  </p>
                  <p>
                    <strong>Privacy:</strong> Your video stays local. Only extracted
                    frames (224×224 JPEG) are sent to the server for NVIDIA NIM VLM
                    analysis (Llama-3.2-11b-Vision).
                  </p>
                  <p>
                    <strong>Result:</strong> Upon completion, an executive report
                    will be generated with Llama-3.3-70b including technical
                    recommendations and cost estimates.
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
            <div className="flex items-start gap-2 text-red-600">
              <AlertTriangle className="w-5 h-5 flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium">Processing Error</p>
                <p className="text-xs text-red-500 mt-1">{error}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
