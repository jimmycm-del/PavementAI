import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { execFile } from "child_process";
import { promisify } from "util";
import { writeFile, mkdir } from "fs/promises";
import path from "path";
import { v4 as uuidv4 } from "uuid";

const execFileAsync = promisify(execFile);

const UPLOAD_DIR = "/tmp/pavement-sessions";

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const video = formData.get("video") as File | null;

    if (!video) {
      return NextResponse.json({ error: "No video file provided" }, { status: 400 });
    }

    // Validate extension
    const ext = path.extname(video.name).toLowerCase();
    const allowedExts = [".mp4", ".mov", ".avi"];
    if (!allowedExts.includes(ext)) {
      return NextResponse.json(
        { error: `Invalid extension: ${ext}. Allowed: ${allowedExts.join(", ")}` },
        { status: 400 }
      );
    }

    const sessionId = uuidv4();
    const sessionDir = path.join(UPLOAD_DIR, sessionId);
    await mkdir(sessionDir, { recursive: true });

    const videoPath = path.join(sessionDir, `video${ext}`);

    // Save video
    const buffer = Buffer.from(await video.arrayBuffer());
    const fileSizeMb = buffer.length / (1024 * 1024);

    if (fileSizeMb > 500) {
      return NextResponse.json({ error: "File too large. Max 500MB" }, { status: 400 });
    }

    await writeFile(videoPath, buffer);

    // Get video metadata using Python script
    let metadata: Record<string, unknown> = {};
    try {
      const pythonBin = process.env.PYTHON_BIN || path.join(process.cwd(), "scripts/run_python.sh");
      const { stdout } = await execFileAsync(pythonBin, [
        path.join(process.cwd(), "scripts/video_processor.py"),
        "metadata",
        videoPath,
      ], { timeout: 30000 });
      metadata = JSON.parse(stdout);

      if (metadata.error) {
        return NextResponse.json({ error: metadata.error }, { status: 400 });
      }

      if ((metadata.duration_sec as number) > 600) {
        return NextResponse.json({ error: "Video too long. Max 10 minutes" }, { status: 400 });
      }
    } catch (e) {
      return NextResponse.json(
        { error: `Could not read video: ${e instanceof Error ? e.message : String(e)}` },
        { status: 400 }
      );
    }

    // Estimate frames
    const fps = parseInt(process.env.FRAME_EXTRACTION_FPS || "1");
    const maxFrames = parseInt(process.env.MAX_FRAMES_PER_SESSION || "15");
    const estimatedFrames = Math.min(
      Math.floor((metadata.duration_sec as number) * fps),
      maxFrames
    );

    // Save session to DB
    await db.session.create({
      data: {
        id: sessionId,
        videoFilename: video.name,
        videoPath: videoPath,
        durationSec: metadata.duration_sec as number,
        fpsOriginal: metadata.fps as number,
        resolution: metadata.resolution as string,
        fileSizeMb: fileSizeMb,
        status: "PENDING",
      },
    });

    return NextResponse.json({
      session_id: sessionId,
      total_frames_estimate: estimatedFrames,
    });
  } catch (error) {
    console.error("Session creation error:", error);
    return NextResponse.json(
      { error: "Failed to create session" },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const limit = parseInt(searchParams.get("limit") || "20");
    const offset = parseInt(searchParams.get("offset") || "0");

    const [sessions, total] = await Promise.all([
      db.session.findMany({
        orderBy: { createdAt: "desc" },
        take: limit,
        skip: offset,
        include: {
          _count: { select: { frames: { where: { error: false } } } },
        },
      }),
      db.session.count(),
    ]);

    const sessionsWithDamage = sessions.map((s) => ({
      id: s.id,
      video_filename: s.videoFilename,
      status: s.status,
      total_frames: s.totalFrames,
      duration_sec: s.durationSec,
      fps_original: s.fpsOriginal,
      resolution: s.resolution,
      file_size_mb: s.fileSizeMb,
      created_at: s.createdAt.toISOString(),
      updated_at: s.updatedAt.toISOString(),
      damage_count: s._count.frames,
    }));

    return NextResponse.json({
      sessions: sessionsWithDamage,
      total,
      limit,
      offset,
    });
  } catch (error) {
    console.error("List sessions error:", error);
    return NextResponse.json(
      { error: "Failed to fetch sessions" },
      { status: 500 }
    );
  }
}
