import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

/**
 * Normalize old Spanish damage type keys to English
 */
function normalizeDamagesByType(data: Record<string, number>): Record<string, number> {
  const typeMap: Record<string, string> = {
    grieta_lineal: "linear_crack",
    grieta_cocodrilo: "alligator_crack",
    bache: "pothole",
    desgaste: "wear",
    hundimiento: "subsidence",
    sin_daño: "no_damage",
    sin_dano: "no_damage",
  };

  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(data)) {
    const normalizedKey = typeMap[key] || key;
    result[normalizedKey] = (result[normalizedKey] || 0) + value;
  }
  return result;
}

/**
 * Normalize old Spanish severity keys to English
 */
function normalizeDamagesBySeverity(data: Record<string, number>): Record<string, number> {
  const severityMap: Record<string, string> = {
    LEVE: "MINOR",
    MODERADO: "MODERATE",
    SEVERO: "SEVERE",
    "CRÍTICO": "CRITICAL",
    CRITICO: "CRITICAL",
  };

  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(data)) {
    const normalizedKey = severityMap[key] || key;
    result[normalizedKey] = (result[normalizedKey] || 0) + value;
  }
  return result;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: sessionId } = await params;

    const report = await db.report.findFirst({
      where: { sessionId },
      orderBy: { createdAt: "desc" },
    });

    if (!report) {
      return NextResponse.json({ error: "Report not found" }, { status: 404 });
    }

    // Parse and normalize old Spanish keys to English
    const rawDamagesByType = JSON.parse(report.damagesByTypeJson) as Record<string, number>;
    const rawDamagesBySeverity = JSON.parse(report.damagesBySeverityJson) as Record<string, number>;

    return NextResponse.json({
      id: report.id,
      session_id: report.sessionId,
      markdown_text: report.markdownText,
      total_frames_analyzed: report.totalFramesAnalyzed,
      frames_with_damage: report.framesWithDamage,
      damages_by_type: normalizeDamagesByType(rawDamagesByType),
      damages_by_severity: normalizeDamagesBySeverity(rawDamagesBySeverity),
      critical_frames: JSON.parse(report.criticalFramesJson),
      created_at: report.createdAt.toISOString(),
    });
  } catch (error) {
    console.error("Get report error:", error);
    return NextResponse.json({ error: "Failed to fetch report" }, { status: 500 });
  }
}
