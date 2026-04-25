import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { rm } from "fs/promises";
import path from "path";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const session = await db.session.findUnique({ where: { id } });

    if (!session) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }

    return NextResponse.json({
      id: session.id,
      video_filename: session.videoFilename,
      status: session.status,
      total_frames: session.totalFrames,
      duration_sec: session.durationSec,
      fps_original: session.fpsOriginal,
      resolution: session.resolution,
      file_size_mb: session.fileSizeMb,
      created_at: session.createdAt.toISOString(),
      updated_at: session.updatedAt.toISOString(),
    });
  } catch (error) {
    console.error("Get session error:", error);
    return NextResponse.json({ error: "Failed to fetch session" }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const session = await db.session.findUnique({ where: { id } });

    if (!session) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }

    // Delete session directory (video + frames + marker files)
    try {
      const sessionDir = path.dirname(session.videoPath);
      await rm(sessionDir, { recursive: true, force: true });
    } catch {
      // Ignore file deletion errors
    }

    // Delete from DB (cascade deletes frames and reports)
    await db.session.delete({ where: { id } });

    return NextResponse.json({ status: "deleted", session_id: id });
  } catch (error) {
    console.error("Delete session error:", error);
    return NextResponse.json({ error: "Failed to delete session" }, { status: 500 });
  }
}
