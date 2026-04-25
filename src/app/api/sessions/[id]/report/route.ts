import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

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

    return NextResponse.json({
      id: report.id,
      session_id: report.sessionId,
      markdown_text: report.markdownText,
      total_frames_analyzed: report.totalFramesAnalyzed,
      frames_with_damage: report.framesWithDamage,
      damages_by_type: JSON.parse(report.damagesByTypeJson),
      damages_by_severity: JSON.parse(report.damagesBySeverityJson),
      critical_frames: JSON.parse(report.criticalFramesJson),
      created_at: report.createdAt.toISOString(),
    });
  } catch (error) {
    console.error("Get report error:", error);
    return NextResponse.json({ error: "Failed to fetch report" }, { status: 500 });
  }
}
