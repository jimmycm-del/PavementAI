import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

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
  try {
    const { id: sessionId } = await params;

    const frames = await db.frameDetection.findMany({
      where: { sessionId },
      orderBy: { frameIdx: "asc" },
    });

    const formattedFrames = frames.map((f) => {
      // Parse detections and normalize old Spanish keys
      const rawDetections = JSON.parse(f.detectionsJson) as Array<Record<string, unknown>>;
      const normalizedDetections = rawDetections.map(normalizeDetection);

      return {
        id: f.id,
        session_id: f.sessionId,
        frame_idx: f.frameIdx,
        timestamp_sec: f.timestampSec,
        detections: normalizedDetections,
        condition_general: normalizeCondition(f.conditionGeneral),
        requires_immediate_attention: f.requiresImmediateAttention,
        nim_model_used: f.nimModelUsed,
        processing_time_ms: f.processingTimeMs,
        error: f.error,
        frame_thumbnail_b64: f.frameThumbnailB64,
      };
    });

    return NextResponse.json({ frames: formattedFrames, session_id: sessionId });
  } catch (error) {
    console.error("Get frames error:", error);
    return NextResponse.json({ error: "Failed to fetch frames" }, { status: 500 });
  }
}
