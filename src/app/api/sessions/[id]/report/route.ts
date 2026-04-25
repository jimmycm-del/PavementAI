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

/**
 * Force-convert any metric units in existing report markdown to Imperial units.
 * This handles old reports that were generated with m², meters, etc.
 */
function enforceImperialUnits(markdown: string): string {
  let result = markdown;

  // Replace m² / sq m / square meters → sq ft  (1 m² ≈ 10.764 sq ft)
  result = result.replace(/(\d[\d,]*\.?\d*)\s*m²/g, (_, num) => {
    const val = parseFloat(num.replace(/,/g, "")) * 10.764;
    return `${val.toFixed(1)} sq ft`;
  });
  result = result.replace(/(\d[\d,]*\.?\d*)\s*sq\s*m(?:eters?)?/gi, (_, num) => {
    const val = parseFloat(num.replace(/,/g, "")) * 10.764;
    return `${val.toFixed(1)} sq ft`;
  });
  result = result.replace(/square\s+meters?/gi, "sq ft");

  // Replace USD/m² → USD/sq ft
  result = result.replace(/USD\s*\/\s*m²/g, "USD/sq ft");
  result = result.replace(/\$\/m²/g, "$/sq ft");
  result = result.replace(/per\s+m²/gi, "per sq ft");
  result = result.replace(/per\s+square\s+meter/gi, "per sq ft");

  // Replace meters / m (standalone) → ft  (1 m ≈ 3.281 ft)
  result = result.replace(/(\d[\d,]*\.?\d*)\s*(?:linear\s+)?meters?/gi, (_, num) => {
    const val = parseFloat(num.replace(/,/g, "")) * 3.28084;
    return `${val.toFixed(1)} ft`;
  });
  result = result.replace(/(\d[\d,]*\.?\d*)\s+m\b(?!(m|b|s|x))/g, (_, num) => {
    const val = parseFloat(num.replace(/,/g, "")) * 3.28084;
    return `${val.toFixed(1)} ft`;
  });

  // Replace km → miles (1 km ≈ 0.621 miles)
  result = result.replace(/(\d[\d,]*\.?\d*)\s*km/gi, (_, num) => {
    const val = parseFloat(num.replace(/,/g, "")) * 0.621371;
    return `${val.toFixed(2)} miles`;
  });

  // Replace cm → inches
  result = result.replace(/(\d[\d,]*\.?\d*)\s*cm\b/gi, (_, num) => {
    const val = parseFloat(num.replace(/,/g, "")) * 0.393701;
    return `${val.toFixed(1)} in`;
  });

  // Replace mm → inches
  result = result.replace(/(\d[\d,]*\.?\d*)\s*mm\b/gi, (_, num) => {
    const val = parseFloat(num.replace(/,/g, "")) * 0.0393701;
    return `${val.toFixed(2)} in`;
  });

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

    // Force imperial units in report markdown (handles old reports with m²)
    const normalizedMarkdown = enforceImperialUnits(report.markdownText);

    return NextResponse.json({
      id: report.id,
      session_id: report.sessionId,
      markdown_text: normalizedMarkdown,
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
