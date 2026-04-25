import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { analyzeFrame, generateReport } from "@/lib/nim-client";
import { execFile } from "child_process";
import { promisify } from "util";
import { readFile, stat } from "fs/promises";
import path from "path";
import { v4 as uuidv4 } from "uuid";

const execFileAsync = promisify(execFile);

/**
 * Normalize old Spanish detection keys to English for backward compatibility
 */
function normalizeDetection(d: Record<string, unknown>): Record<string, unknown> {
  const typeMap: Record<string, string> = {
    grieta_lineal: "linear_crack",
    grieta_cocodrilo: "alligator_crack",
    bache: "pothole",
    desgaste: "wear",
    hundimiento: "subsidence",
    sin_daño: "no_damage",
    sin_dano: "no_damage",
  };
  const severityMap: Record<string, string> = {
    LEVE: "MINOR",
    MODERADO: "MODERATE",
    SEVERO: "SEVERE",
    "CRÍTICO": "CRITICAL",
    CRITICO: "CRITICAL",
  };

  return {
    type: typeMap[(d.tipo as string)] || d.type || d.tipo || "no_damage",
    severity: severityMap[(d.severidad as string)] || d.severity || d.severidad || "MINOR",
    confidence: d.confidence || d.confianza || 0,
    affected_area_pct: d.affected_area_pct || d.area_afectada_pct || 0,
    description: d.description || d.descripcion || "",
  };
}

/**
 * Normalize old Spanish condition keys to English
 */
function normalizeCondition(condition: string): string {
  const map: Record<string, string> = {
    BUENA: "GOOD",
    REGULAR: "FAIR",
    MALA: "POOR",
    MUY_MALA: "VERY_POOR",
    DESCONOCIDA: "UNKNOWN",
  };
  return map[condition] || condition;
}

/**
 * Save progress info to the session record so the polling endpoint can read it
 */
async function saveProgress(
  sessionId: string,
  data: {
    message?: string;
    totalDamages?: number;
    criticalCount?: number;
    reportPhase?: boolean;
  }
) {
  try {
    const session = await db.session.findUnique({ where: { id: sessionId } });
    if (!session) return;

    let existing: Record<string, unknown> = {};
    try {
      existing = JSON.parse(session.progressInfo || "{}");
    } catch { /* ignore */ }

    const merged = { ...existing, ...data };
    const progressJson = JSON.stringify(merged);

    await db.$executeRaw`UPDATE sessions SET progress_info = ${progressJson}, updated_at = datetime('now') WHERE id = ${sessionId}`;
  } catch (e) {
    console.error("[STREAM] Failed to save progress:", e);
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: sessionId } = await params;

  const session = await db.session.findUnique({ where: { id: sessionId } });
  if (!session) {
    return NextResponse.json({ error: "Session not found" }, { status: 404 });
  }

  // Prevent double processing
  if (session.status === "PROCESSING" || session.status === "COMPLETED") {
    return NextResponse.json({
      message: `Session already ${session.status.toLowerCase()}`,
      status: session.status
    });
  }

  // Start processing in the background — do NOT await
  processSession(sessionId, session.videoPath).catch((e) => {
    console.error("[STREAM] Background processing error:", e);
  });

  return NextResponse.json({ message: "Processing started", session_id: sessionId });
}

async function processSession(sessionId: string, videoPath: string) {
  console.log(`[STREAM] Starting processing for session ${sessionId}`);
  try {
    // Update session status
    await db.session.update({
      where: { id: sessionId },
      data: { status: "PROCESSING" },
    });

    await saveProgress(sessionId, { message: "Loading frames for analysis..." });

    // ──────────────────────────────────────────────────
    // Check if frames were pre-extracted (client-side)
    // ──────────────────────────────────────────────────
    const sessionDir = path.dirname(videoPath);
    const framesExtractedMarker = path.join(sessionDir, "frames_extracted.json");
    
    let frames: Array<{
      timestamp: number;
      frame_idx: number;
      frame_path: string;
      thumb_b64: string;
      file_size_bytes: number;
    }> = [];

    let markerExists = false;
    try {
      await stat(framesExtractedMarker);
      markerExists = true;
    } catch {
      // Marker doesn't exist — use Python extraction
    }

    if (markerExists) {
      // ──────────────────────────────────────────────────
      // PATH A: Frames pre-extracted by client — skip Python
      // ──────────────────────────────────────────────────
      console.log(`[STREAM] Pre-extracted frames found — skipping Python extraction`);
      await saveProgress(sessionId, { message: "Frames loaded. Starting AI analysis..." });

      const markerContent = await readFile(framesExtractedMarker, "utf-8");
      const markerData = JSON.parse(markerContent);
      
      frames = markerData.frames.map((f: Record<string, unknown>) => ({
        timestamp: (f.timestamp as number) || 0,
        frame_idx: (f.frame_idx as number) || 0,
        frame_path: (f.frame_path as string) || "",
        thumb_b64: "", // Thumbnails are the frames themselves at 224x224
        file_size_bytes: (f.file_size_bytes as number) || 0,
      }));

      console.log(`[STREAM] Loaded ${frames.length} pre-extracted frames from marker`);
    } else {
      // ──────────────────────────────────────────────────
      // PATH B: No pre-extracted frames — use Python (legacy)
      // ──────────────────────────────────────────────────
      await saveProgress(sessionId, { message: "Extracting frames from video..." });

      const fps = parseInt(process.env.FRAME_EXTRACTION_FPS || "1");
      const maxFrames = Math.min(parseInt(process.env.MAX_FRAMES_PER_SESSION || "6"), 6);
      const pythonBin = process.env.PYTHON_BIN || path.join(process.cwd(), "scripts/run_python.sh");
      const scriptPath = path.join(process.cwd(), "scripts/video_processor.py");

      console.log(`[STREAM] Running: ${pythonBin} ${scriptPath} extract_frames ${videoPath} ${sessionDir} ${fps} ${maxFrames}`);

      const { stdout, stderr } = await execFileAsync(pythonBin, [
        scriptPath,
        "extract_frames",
        videoPath,
        sessionDir,
        String(fps),
        String(maxFrames),
      ], { timeout: 180000, maxBuffer: 10 * 1024 * 1024 });

      if (stderr) {
        console.log(`[STREAM] Python stderr: ${stderr.slice(0, 500)}`);
      }

      let framesResult: Record<string, unknown>;
      try {
        framesResult = JSON.parse(stdout);
      } catch (parseErr) {
        console.error(`[STREAM] Failed to parse Python output: ${stdout.slice(0, 500)}`);
        throw new Error(`Frame extraction failed: could not parse output`);
      }

      if (framesResult.error) {
        throw new Error(String(framesResult.error));
      }

      frames = (framesResult.frames as Array<Record<string, unknown>>).map((f) => ({
        timestamp: (f.timestamp as number) || 0,
        frame_idx: (f.frame_idx as number) || 0,
        frame_path: (f.frame_path as string) || "",
        thumb_b64: (f.thumb_b64 as string) || "",
        file_size_bytes: (f.file_size_bytes as number) || 0,
      }));

      console.log(`[STREAM] Extracted ${frames.length} frames via Python`);
    }

    const totalFrames = frames.length;

    await db.session.update({
      where: { id: sessionId },
      data: { totalFrames },
    });

    await saveProgress(sessionId, {
      message: `Loaded ${totalFrames} frames. Starting AI analysis...`,
    });

    // Process each frame — read from disk
    let allDetections: Array<Record<string, unknown>> = [];
    let criticalCount = 0;

    for (let i = 0; i < frames.length; i++) {
      const frame = frames[i];
      try {
        // Read frame JPEG from disk and convert to base64
        const frameBuffer = await readFile(frame.frame_path);
        const frameB64 = frameBuffer.toString("base64");

        console.log(`[STREAM] Frame ${i}: read ${frameBuffer.length}B from disk → base64 ${frameB64.length}B`);

        // Safety check: if base64 is suspiciously large, skip
        if (frameB64.length > 100 * 1024) {
          console.error(`[STREAM] Frame ${i} base64 too large (${(frameB64.length / 1024).toFixed(1)}KB) — skipping`);
          await db.frameDetection.create({
            data: {
              sessionId,
              frameIdx: frame.frame_idx,
              timestampSec: frame.timestamp,
              detectionsJson: "[]",
              conditionGeneral: "UNKNOWN",
              requiresImmediateAttention: false,
              nimModelUsed: "none",
              processingTimeMs: 0,
              error: true,
              frameThumbnailB64: frame.thumb_b64,
            },
          });
          continue;
        }

        const result = await analyzeFrame(
          frameB64,
          frame.frame_idx,
          frame.timestamp
        );

        // Normalize detections
        const normalizedDetections = result.damages_detected.map(d => {
          const obj = d as unknown as Record<string, unknown>;
          return normalizeDetection(obj);
        });

        // For pre-extracted frames, use the frame itself as thumbnail (224×224 is already tiny)
        const thumbB64 = frame.thumb_b64 || frameB64;

        // Save to DB
        await db.frameDetection.create({
          data: {
            sessionId,
            frameIdx: result.frame_idx,
            timestampSec: result.timestamp_sec,
            detectionsJson: JSON.stringify(normalizedDetections),
            conditionGeneral: normalizeCondition(result.general_condition),
            requiresImmediateAttention: result.requires_immediate_attention,
            nimModelUsed: result.nim_model_used,
            processingTimeMs: result.processing_time_ms,
            error: result.error,
            frameThumbnailB64: thumbB64,
          },
        });

        allDetections = allDetections.concat(normalizedDetections);
        if (result.requires_immediate_attention) criticalCount++;

        // Save progress to DB for polling
        await saveProgress(sessionId, {
          message: `Analyzing frame ${i + 1} of ${totalFrames}...`,
          totalDamages: allDetections.length,
          criticalCount,
        });

      } catch (e) {
        console.error(`[STREAM] Frame ${frame.frame_idx} error:`, e);
        await db.frameDetection.create({
          data: {
            sessionId,
            frameIdx: frame.frame_idx,
            timestampSec: frame.timestamp,
            detectionsJson: "[]",
            conditionGeneral: "UNKNOWN",
            requiresImmediateAttention: false,
            nimModelUsed: "none",
            processingTimeMs: 0,
            error: true,
            frameThumbnailB64: frame.thumb_b64,
          },
        });
      }
    }

    // Update progress — report generation phase
    await saveProgress(sessionId, { message: "Generating executive report...", reportPhase: true });

    // Aggregate stats
    const damagesByType: Record<string, number> = {};
    const damagesBySeverity: Record<string, number> = {};
    for (const d of allDetections) {
      const tipo = (d.type as string) || "no_damage";
      const severidad = (d.severity as string) || "MINOR";
      damagesByType[tipo] = (damagesByType[tipo] || 0) + 1;
      damagesBySeverity[severidad] = (damagesBySeverity[severidad] || 0) + 1;
    }

    const framesWithDamage = allDetections.filter(
      (d) => (d.type as string) !== "no_damage"
    ).length;

    const sessionSummary = {
      session_id: sessionId,
      total_frames_analyzed: totalFrames,
      frames_with_damage: framesWithDamage,
      total_detections: allDetections.length,
      damages_by_type: damagesByType,
      damages_by_severity: damagesBySeverity,
      critical_count: criticalCount,
      avg_confidence:
        allDetections.length > 0
          ? allDetections.reduce((a, d) => a + ((d.confidence as number) || 0), 0) /
            allDetections.length
          : 0,
      avg_area_affected:
        allDetections.length > 0
          ? allDetections.reduce(
              (a, d) => a + ((d.affected_area_pct as number) || 0),
              0
            ) / allDetections.length
          : 0,
    };

    // Generate report
    const reportMarkdown = await generateReport(sessionSummary);

    const reportId = uuidv4();
    await db.report.create({
      data: {
        id: reportId,
        sessionId,
        markdownText: reportMarkdown,
        totalFramesAnalyzed: totalFrames,
        framesWithDamage,
        damagesByTypeJson: JSON.stringify(damagesByType),
        damagesBySeverityJson: JSON.stringify(damagesBySeverity),
        criticalFramesJson: JSON.stringify([]),
      },
    });

    await db.session.update({
      where: { id: sessionId },
      data: { status: "COMPLETED" },
    });

    console.log(`[STREAM] Session ${sessionId} completed successfully`);
  } catch (e) {
    console.error("Session processing error:", e);
    await db.session.update({
      where: { id: sessionId },
      data: { status: "FAILED" },
    });
    await saveProgress(sessionId, {
      message: e instanceof Error ? e.message : String(e),
    });
  }
}

// Keep GET for backward compatibility
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: sessionId } = await params;

  const session = await db.session.findUnique({ where: { id: sessionId } });
  if (!session) {
    return new Response(JSON.stringify({ error: "Session not found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (session.status === "COMPLETED" || session.status === "PROCESSING") {
    return NextResponse.json({
      status: session.status,
      message: `Session is ${session.status.toLowerCase()}`,
    });
  }

  processSession(sessionId, session.videoPath).catch((e) => {
    console.error("[STREAM] Background processing error:", e);
  });

  return NextResponse.json({ message: "Processing started", session_id: sessionId });
}
