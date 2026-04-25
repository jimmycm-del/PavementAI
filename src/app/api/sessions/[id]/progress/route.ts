import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: sessionId } = await params;

    const session = await db.session.findUnique({
      where: { id: sessionId },
    });

    if (!session) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }

    // Count processed frames
    const framesProcessed = await db.frameDetection.count({
      where: { sessionId, error: false },
    });

    const errorFrames = await db.frameDetection.count({
      where: { sessionId, error: true },
    });

    // Parse progress info from session
    let progressInfo: Record<string, unknown> = {};
    try {
      progressInfo = JSON.parse(session.progressInfo || "{}");
    } catch {
      // ignore
    }

    // Calculate progress percentage
    const totalFrames = session.totalFrames || 0;
    let progress = 0;
    if (session.status === "COMPLETED") {
      progress = 100;
    } else if (session.status === "FAILED") {
      progress = -1;
    } else if (session.status === "PROCESSING") {
      const isReportPhase = progressInfo.reportPhase === true;
      if (isReportPhase) {
        progress = 90;
      } else if (totalFrames > 0) {
        const analysisProgress = framesProcessed / totalFrames;
        progress = Math.floor(5 + analysisProgress * 80);
      } else {
        // Frame extraction phase — show at least 3% so user knows it's alive
        progress = 3;
      }
    } else if (session.status === "PENDING") {
      progress = 0;
    }

    // Get aggregate stats from progress info
    const totalDamages = (progressInfo.totalDamages as number) || 0;
    const criticalCount = (progressInfo.criticalCount as number) || 0;
    // Provide a default message based on status if none saved yet
    let message = (progressInfo.message as string) || "";
    if (!message && session.status === "PROCESSING") {
      if (totalFrames > 0) {
        message = `Analyzing frames (${framesProcessed}/${totalFrames})...`;
      } else {
        message = "Extracting frames from video...";
      }
    } else if (!message && session.status === "PENDING") {
      message = "Waiting to start processing...";
    }

    // Get report if completed
    let reportId: string | null = null;
    if (session.status === "COMPLETED") {
      const report = await db.report.findFirst({
        where: { sessionId },
        orderBy: { createdAt: "desc" },
      });
      reportId = report?.id || null;
    }

    // Format recent frame detections (last 10 for live feed)
    const recentFrames = await db.frameDetection.findMany({
      where: { sessionId },
      orderBy: { frameIdx: "desc" },
      take: 10,
    });

    const formattedRecentFrames = recentFrames.map((f) => {
      const rawDetections = JSON.parse(f.detectionsJson) as Array<Record<string, unknown>>;
      const normalizedDetections = rawDetections.map((d) => ({
        type: d.type || d.tipo || "no_damage",
        severity: d.severity || d.severidad || "MINOR",
        confidence: d.confidence || d.confianza || 0,
        affected_area_pct: d.affected_area_pct || d.area_afectada_pct || 0,
        description: d.description || d.descripcion || "",
      }));

      return {
        frame_idx: f.frameIdx,
        timestamp: f.timestampSec,
        detections: normalizedDetections,
        condition_general: f.conditionGeneral,
        requires_immediate_attention: f.requiresImmediateAttention,
        error: f.error,
      };
    });

    return NextResponse.json({
      status: session.status,
      progress,
      message,
      frames_processed: framesProcessed + errorFrames,
      total_frames: totalFrames,
      total_damages: totalDamages,
      critical_count: criticalCount,
      report_id: reportId,
      recent_frames: Array.isArray(formattedRecentFrames) ? formattedRecentFrames : [],
    });
  } catch (error) {
    console.error("Get progress error:", error);
    return NextResponse.json({
      status: "ERROR",
      progress: -1,
      message: "Failed to fetch progress",
      frames_processed: 0,
      total_frames: 0,
      total_damages: 0,
      critical_count: 0,
      report_id: null,
      recent_frames: [],
    }, { status: 500 });
  }
}
