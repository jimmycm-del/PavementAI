import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { analyzeFrame, generateReport } from "@/lib/nim-client";
import { execFile } from "child_process";
import { promisify } from "util";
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

  // Set up SSE response
  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream({
    async start(controller) {
      const send = (data: Record<string, unknown>) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
        } catch {
          closed = true;
        }
      };

      try {
        // Update session status
        await db.session.update({
          where: { id: sessionId },
          data: { status: "PROCESSING" },
        });

        send({ type: "status", message: "Extracting frames from video...", progress: 0 });

        // Extract frames using Python script
        const fps = parseInt(process.env.FRAME_EXTRACTION_FPS || "1");
        const maxFrames = parseInt(process.env.MAX_FRAMES_PER_SESSION || "15");
        const pythonBin = process.env.PYTHON_BIN || "/home/z/.venv/bin/python3";
        const { stdout } = await execFileAsync(pythonBin, [
          path.join(process.cwd(), "scripts/video_processor.py"),
          "extract_frames",
          session.videoPath,
          String(fps),
          String(maxFrames),
        ], { timeout: 120000, maxBuffer: 50 * 1024 * 1024 });

        const framesResult = JSON.parse(stdout);
        if (framesResult.error) {
          throw new Error(framesResult.error);
        }

        const frames: Array<{
          timestamp: number;
          base64_jpg: string;
          frame_idx: number;
          thumbnail_b64: string;
          size_kb: number;
        }> = framesResult.frames;

        console.log(`[STREAM] Extracted ${frames.length} frames, total: ${framesResult.total_size_mb}MB`);
        frames.forEach((f, i) => {
          console.log(`[STREAM] Frame ${i}: ${f.size_kb}KB base64`);
        });

        const totalFrames = frames.length;

        await db.session.update({
          where: { id: sessionId },
          data: { totalFrames },
        });

        send({
          type: "status",
          message: `Extracted ${totalFrames} frames. Starting AI analysis...`,
          progress: 5,
        });

        // Process each frame
        let allDetections: Array<Record<string, unknown>> = [];
        let criticalCount = 0;

        for (let i = 0; i < frames.length; i++) {
          if (closed) break;

          const frame = frames[i];
          try {
            const result = await analyzeFrame(
              frame.base64_jpg,
              frame.frame_idx,
              frame.timestamp
            );

            // Normalize detections (handles both old Spanish and new English keys)
            const normalizedDetections = result.damages_detected.map(d => {
              const obj = d as unknown as Record<string, unknown>;
              return normalizeDetection(obj);
            });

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
                frameThumbnailB64: frame.thumbnail_b64,
              },
            });

            allDetections = allDetections.concat(normalizedDetections);
            if (result.requires_immediate_attention) criticalCount++;

            const progress = Math.floor(5 + ((i + 1) / totalFrames) * 80);

            send({
              type: "frame",
              progress,
              frame_idx: frame.frame_idx,
              timestamp: frame.timestamp,
              detections: normalizedDetections,
              condition_general: normalizeCondition(result.general_condition),
              requires_immediate_attention: result.requires_immediate_attention,
              error: result.error,
              total_damages: allDetections.length,
              critical_count: criticalCount,
              frames_processed: i + 1,
              total_frames: totalFrames,
            });
          } catch (e) {
            const progress = Math.floor(5 + ((i + 1) / totalFrames) * 80);
            send({
              type: "frame_error",
              frame_idx: frame.frame_idx,
              error: e instanceof Error ? e.message : String(e),
              progress,
            });
          }
        }

        // Aggregate stats
        send({ type: "status", message: "Generating executive report...", progress: 90 });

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

        send({
          type: "complete",
          progress: 100,
          report_id: reportId,
          summary: sessionSummary,
        });
      } catch (e) {
        console.error("Session stream error:", e);
        await db.session.update({
          where: { id: sessionId },
          data: { status: "FAILED" },
        });
        send({
          type: "error",
          message: e instanceof Error ? e.message : String(e),
          progress: -1,
        });
      } finally {
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
