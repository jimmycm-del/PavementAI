import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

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

    const formattedFrames = frames.map((f) => ({
      id: f.id,
      session_id: f.sessionId,
      frame_idx: f.frameIdx,
      timestamp_sec: f.timestampSec,
      detections: JSON.parse(f.detectionsJson),
      condition_general: f.conditionGeneral,
      requires_immediate_attention: f.requiresImmediateAttention,
      nim_model_used: f.nimModelUsed,
      processing_time_ms: f.processingTimeMs,
      error: f.error,
      frame_thumbnail_b64: f.frameThumbnailB64,
    }));

    return NextResponse.json({ frames: formattedFrames, session_id: sessionId });
  } catch (error) {
    console.error("Get frames error:", error);
    return NextResponse.json({ error: "Failed to fetch frames" }, { status: 500 });
  }
}
