import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { execFile } from "child_process";
import { promisify } from "util";
import { writeFile, mkdir, readFile } from "fs/promises";
import path from "path";
import { v4 as uuidv4 } from "uuid";

const execFileAsync = promisify(execFile);

const UPLOAD_DIR = "/tmp/pavement-sessions";

// Route segment config — allow large uploads up to 500MB
export const runtime = "nodejs";
export const maxDuration = 300; // 5 minutes timeout for large uploads

/**
 * Parse multipart form data manually from raw bytes.
 * This is needed because the Caddy proxy sometimes strips the boundary
 * from the Content-Type header, making request.formData() fail.
 */
function parseMultipart(body: Uint8Array, boundary: string): Map<string, { name: string; filename: string; data: Uint8Array; contentType: string }> {
  const result = new Map<string, { name: string; filename: string; data: Uint8Array; contentType: string }>();
  const decoder = new TextDecoder();
  
  const boundaryBytes = new TextEncoder().encode(`--${boundary}`);
  const parts = [];
  
  // Find all boundary positions
  let pos = 0;
  while (pos < body.length) {
    const idx = body.findIndex((byte, i) => {
      if (i < pos) return false;
      for (let j = 0; j < boundaryBytes.length; j++) {
        if (body[i + j] !== boundaryBytes[j]) return false;
      }
      return true;
    });
    if (idx === -1) break;
    parts.push(idx);
    pos = idx + boundaryBytes.length;
  }
  
  // Parse each part between boundaries
  for (let i = 0; i < parts.length - 1; i++) {
    const start = parts[i] + boundaryBytes.length;
    const end = parts[i + 1];
    
    // Skip the CRLF after boundary
    const partStart = start + 2; // \r\n
    const partData = body.slice(partStart, end);
    
    // Find header/body separator (\r\n\r\n)
    let headerEnd = 0;
    for (let j = 0; j < partData.length - 3; j++) {
      if (partData[j] === 13 && partData[j+1] === 10 && partData[j+2] === 13 && partData[j+3] === 10) {
        headerEnd = j;
        break;
      }
    }
    
    if (headerEnd === 0) continue;
    
    const headerStr = decoder.decode(partData.slice(0, headerEnd));
    const bodyBytes = partData.slice(headerEnd + 4);
    
    // Remove trailing \r\n from body
    let bodyEnd = bodyBytes.length;
    if (bodyEnd > 1 && bodyBytes[bodyEnd - 2] === 13 && bodyBytes[bodyEnd - 1] === 10) {
      bodyEnd -= 2;
    }
    
    // Parse Content-Disposition header
    const nameMatch = headerStr.match(/name="([^"]+)"/);
    const filenameMatch = headerStr.match(/filename="([^"]+)"/);
    const contentTypeMatch = headerStr.match(/Content-Type:\s*(\S+)/i);
    
    if (nameMatch) {
      result.set(nameMatch[1], {
        name: nameMatch[1],
        filename: filenameMatch?.[1] || "unknown",
        data: bodyBytes.slice(0, bodyEnd),
        contentType: contentTypeMatch?.[1] || "application/octet-stream",
      });
    }
  }
  
  return result;
}

export async function POST(request: NextRequest) {
  try {
    const contentType = request.headers.get("content-type") || "";

    // ──────────────────────────────────────────────────
    // PATH A: Pre-extracted frames upload (NEW — preferred)
    // Client-side extraction sends frames + metadata, no full video.
    // Payload is typically ~6-12KB instead of hundreds of MB.
    // ──────────────────────────────────────────────────
    if (contentType.includes("multipart/form-data")) {
      try {
        const formData = await request.formData();
        const metadataStr = formData.get("metadata") as string | null;

        if (metadataStr) {
          // This is a frames upload from client-side extraction
          console.log("[SESSION] Received pre-extracted frames upload");
          const metadata = JSON.parse(metadataStr);

          const sessionId = uuidv4();
          const sessionDir = path.join(UPLOAD_DIR, sessionId, "frames");
          await mkdir(sessionDir, { recursive: true });

          // Save each frame to disk
          const frameEntries: Array<{
            frameIdx: number;
            timestampSec: number;
            framePath: string;
            thumbB64: string;
            sizeBytes: number;
          }> = [];

          let frameIdx = 0;
          while (true) {
            const frameBlob = formData.get(`frame_${frameIdx}`) as Blob | null;
            const frameMetaStr = formData.get(`frame_meta_${frameIdx}`) as string | null;

            if (!frameBlob || !frameMetaStr) break;

            const frameMeta = JSON.parse(frameMetaStr);
            const framePath = path.join(sessionDir, `frame_${frameIdx}.jpg`);

            // Save frame JPEG to disk
            const frameBuffer = Buffer.from(await frameBlob.arrayBuffer());
            await writeFile(framePath, frameBuffer);

            // Generate a tiny thumbnail as base64 (for DB display)
            // The frame itself IS the thumbnail since it's only 224x224
            const thumbB64 = frameBuffer.toString("base64");

            frameEntries.push({
              frameIdx: frameMeta.frame_idx,
              timestampSec: frameMeta.timestamp_sec,
              framePath,
              thumbB64,
              sizeBytes: frameMeta.size_bytes || frameBuffer.length,
            });

            console.log(`[SESSION] Saved frame ${frameIdx}: ${framePath} (${frameBuffer.length}B)`);
            frameIdx++;
          }

          if (frameEntries.length === 0) {
            return NextResponse.json(
              { error: "No frames received. Please try again." },
              { status: 400 }
            );
          }

          // Create a marker file to indicate frames were pre-extracted
          await writeFile(
            path.join(UPLOAD_DIR, sessionId, "frames_extracted.json"),
            JSON.stringify({
              frames: frameEntries.map((f) => ({
                frame_idx: f.frameIdx,
                timestamp: f.timestampSec,
                frame_path: f.framePath,
                thumb_b64: "", // Don't store in marker file — too large
                file_size_bytes: f.sizeBytes,
              })),
              extracted_at: new Date().toISOString(),
              source: "client-side",
            })
          );

          // Save session to DB — mark as PENDING with pre-extracted frames
          await db.session.create({
            data: {
              id: sessionId,
              videoFilename: metadata.video_filename || "video.mp4",
              videoPath: path.join(UPLOAD_DIR, sessionId, "video.mp4"), // Placeholder path — video not uploaded
              durationSec: metadata.duration_sec || 0,
              fpsOriginal: metadata.fps || 1,
              resolution: metadata.resolution || "unknown",
              fileSizeMb: metadata.file_size_mb || 0,
              status: "PENDING",
              totalFrames: frameEntries.length,
              progressInfo: JSON.stringify({
                pre_extracted: true,
                frame_count: frameEntries.length,
              }),
            },
          });

          console.log(
            `[SESSION] Created session ${sessionId} with ${frameEntries.length} pre-extracted frames`
          );

          return NextResponse.json({
            session_id: sessionId,
            total_frames_estimate: frameEntries.length,
          });
        }
      } catch (formErr) {
        console.error("[SESSION] FormData parse error:", formErr instanceof Error ? formErr.message : String(formErr));
        // Fall through to legacy video upload path
      }
    }

    // ──────────────────────────────────────────────────
    // PATH B: Legacy full video upload (FALLBACK)
    // Uploads the entire video file, then extracts frames server-side.
    // This may fail for large videos due to gateway body size limits.
    // ──────────────────────────────────────────────────
    console.log(`[SESSION] Receiving video upload, content-type: ${contentType}`);
    let videoFile: File | null = null;
    let videoFileName = "upload.mp4";

    // Read the raw body — use arrayBuffer for large files
    let rawBody: ArrayBuffer;
    try {
      rawBody = await request.arrayBuffer();
    } catch (bodyErr) {
      console.error("[SESSION] Failed to read request body:", bodyErr);
      return NextResponse.json(
        { error: "Failed to read upload data. The file may be too large for the server to accept." },
        { status: 413 }
      );
    }
    const rawBytes = new Uint8Array(rawBody);

    console.log(`[SESSION] Received ${rawBytes.length} bytes (${(rawBytes.length / 1024 / 1024).toFixed(1)}MB)`);

    if (rawBytes.length === 0) {
      return NextResponse.json({ error: "Empty request body" }, { status: 400 });
    }

    // Strategy 1: Try to parse multipart manually (handles proxy boundary stripping)
    const boundaryMatch = contentType.match(/boundary=([^\s;]+)/);
    if (boundaryMatch) {
      try {
        const parts = parseMultipart(rawBytes, boundaryMatch[1]);
        const videoPart = parts.get("video");
        if (videoPart && videoPart.data.length > 0) {
          videoFileName = videoPart.filename;
          videoFile = new File([videoPart.data], videoPart.filename, { type: videoPart.contentType });
          console.log(`[SESSION] Parsed multipart: ${videoPart.filename} (${(videoPart.data.length / 1024 / 1024).toFixed(1)}MB)`);
        }
      } catch (parseErr) {
        console.error("[SESSION] Manual multipart parse failed:", parseErr instanceof Error ? parseErr.message : String(parseErr));
      }
    }

    // Strategy 2: If no boundary found, treat entire body as raw video file
    if (!videoFile && rawBytes.length > 0) {
      // Detect video format from magic bytes
      let ext = ".mp4";
      let mimeType = "video/mp4";
      
      // Check for common video file signatures
      if (rawBytes[0] === 0x00 && rawBytes[1] === 0x00 && rawBytes[2] === 0x00 && 
          (rawBytes[3] === 0x18 || rawBytes[3] === 0x1C || rawBytes[3] === 0x20)) {
        ext = ".mp4";
        mimeType = "video/mp4";
      } else if (rawBytes[0] === 0x1A && rawBytes[1] === 0x45 && rawBytes[2] === 0xDF && rawBytes[3] === 0xA3) {
        ext = ".mkv";
        mimeType = "video/x-matroska";
      } else if (contentType.includes("quicktime")) {
        ext = ".mov";
        mimeType = "video/quicktime";
      } else if (contentType.includes("avi")) {
        ext = ".avi";
        mimeType = "video/x-msvideo";
      }

      videoFileName = `upload_${Date.now()}${ext}`;
      videoFile = new File([rawBytes], videoFileName, { type: mimeType });
      console.log(`[SESSION] Treating raw body as video: ${videoFileName} (${(rawBytes.length / 1024 / 1024).toFixed(1)}MB)`);
    }

    if (!videoFile) {
      return NextResponse.json({ 
        error: "No video file received. Please try again." 
      }, { status: 400 });
    }

    // Validate extension
    const ext = path.extname(videoFile.name).toLowerCase() || ".mp4";
    const allowedExts = [".mp4", ".mov", ".avi", ".mkv"];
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
    const buffer = Buffer.from(await videoFile.arrayBuffer());
    const fileSizeMb = buffer.length / (1024 * 1024);

    if (fileSizeMb > 500) {
      return NextResponse.json({ error: "File too large. Max 500MB" }, { status: 400 });
    }

    if (buffer.length === 0) {
      return NextResponse.json({ error: "Empty video file received" }, { status: 400 });
    }

    await writeFile(videoPath, buffer);

    console.log(`[SESSION] Saved video: ${videoPath} (${fileSizeMb.toFixed(1)}MB)`);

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
      console.error("[SESSION] Video metadata error:", e);
      return NextResponse.json(
        { error: `Could not read video: ${e instanceof Error ? e.message : String(e)}` },
        { status: 400 }
      );
    }

    // Estimate frames
    const fps = parseInt(process.env.FRAME_EXTRACTION_FPS || "1");
    const maxFrames = Math.min(parseInt(process.env.MAX_FRAMES_PER_SESSION || "8"), 8);
    const estimatedFrames = Math.min(
      Math.floor((metadata.duration_sec as number) * fps),
      maxFrames
    );

    // Save session to DB
    await db.session.create({
      data: {
        id: sessionId,
        videoFilename: videoFile.name,
        videoPath: videoPath,
        durationSec: metadata.duration_sec as number,
        fpsOriginal: metadata.fps as number,
        resolution: metadata.resolution as string,
        fileSizeMb: fileSizeMb,
        status: "PENDING",
      },
    });

    console.log(`[SESSION] Created session ${sessionId}, estimated frames: ${estimatedFrames}`);

    return NextResponse.json({
      session_id: sessionId,
      total_frames_estimate: estimatedFrames,
    });
  } catch (error) {
    console.error("Session creation error:", error);
    const errMsg = error instanceof Error ? error.message : String(error);
    return NextResponse.json(
      { error: `Failed to create session: ${errMsg}` },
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
