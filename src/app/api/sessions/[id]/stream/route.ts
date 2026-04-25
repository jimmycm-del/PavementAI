import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { analyzeFrame, generateReport } from "@/lib/nim-client";
import { execFile } from "child_process";
import { promisify } from "util";
import path from "path";
import { v4 as uuidv4 } from "uuid";

const execFileAsync = promisify(execFile);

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

        send({ type: "status", message: "Extrayendo frames del video...", progress: 0 });

        // Extract frames using Python script
        const fps = parseInt(process.env.FRAME_EXTRACTION_FPS || "1");
        const maxFrames = parseInt(process.env.MAX_FRAMES_PER_SESSION || "15");
        const { stdout } = await execFileAsync("python3", [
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
        // Log individual frame sizes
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
          message: `Se extrajeron ${totalFrames} frames. Iniciando análisis con IA...`,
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

            // Save to DB
            await db.frameDetection.create({
              data: {
                sessionId,
                frameIdx: result.frame_idx,
                timestampSec: result.timestamp_sec,
                detectionsJson: JSON.stringify(result.daños_detectados),
                conditionGeneral: result.condicion_general,
                requiresImmediateAttention: result.requiere_atencion_inmediata,
                nimModelUsed: result.nim_model_used,
                processingTimeMs: result.processing_time_ms,
                error: result.error,
                frameThumbnailB64: frame.thumbnail_b64,
              },
            });

            allDetections = allDetections.concat(
              result.daños_detectados as unknown as Record<string, unknown>[]
            );
            if (result.requiere_atencion_inmediata) criticalCount++;

            const progress = Math.floor(5 + ((i + 1) / totalFrames) * 80);

            send({
              type: "frame",
              progress,
              frame_idx: frame.frame_idx,
              timestamp: frame.timestamp,
              detections: result.daños_detectados,
              condition_general: result.condicion_general,
              requires_immediate_attention: result.requiere_atencion_inmediata,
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
        send({ type: "status", message: "Generando reporte ejecutivo...", progress: 90 });

        const damagesByType: Record<string, number> = {};
        const damagesBySeverity: Record<string, number> = {};
        for (const d of allDetections) {
          const tipo = (d.tipo as string) || "sin_daño";
          const severidad = (d.severidad as string) || "LEVE";
          damagesByType[tipo] = (damagesByType[tipo] || 0) + 1;
          damagesBySeverity[severidad] = (damagesBySeverity[severidad] || 0) + 1;
        }

        const framesWithDamage = allDetections.filter(
          (d) => (d.tipo as string) !== "sin_daño"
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
              ? allDetections.reduce((a, d) => a + ((d.confianza as number) || 0), 0) /
                allDetections.length
              : 0,
          avg_area_affected:
            allDetections.length > 0
              ? allDetections.reduce(
                  (a, d) => a + ((d.area_afectada_pct as number) || 0),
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
