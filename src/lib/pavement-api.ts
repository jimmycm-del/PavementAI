// Frontend API client - all requests go through Next.js API routes

export interface SessionInfo {
  id: string;
  video_filename: string;
  status: string;
  total_frames: number | null;
  duration_sec: number | null;
  fps_original: number | null;
  resolution: string | null;
  file_size_mb: number | null;
  created_at: string;
  updated_at: string;
  damage_count: number;
}

export interface SessionCreateResponse {
  session_id: string;
  total_frames_estimate: number;
}

export interface ReportData {
  id: string;
  session_id: string;
  markdown_text: string;
  total_frames_analyzed: number;
  frames_with_damage: number;
  damages_by_type: Record<string, number>;
  damages_by_severity: Record<string, number>;
  critical_frames: number[];
  created_at: string;
}

export interface FrameDetection {
  id: number;
  session_id: string;
  frame_idx: number;
  timestamp_sec: number;
  detections: DamageDetection[];
  condition_general: string;
  requires_immediate_attention: boolean;
  nim_model_used: string;
  processing_time_ms: number;
  error: boolean;
  frame_thumbnail_b64: string | null;
}

export interface DamageDetection {
  type: string;
  severity: string;
  confidence: number;
  affected_area_pct: number;
  description: string;
}

export interface SSEEvent {
  type: "status" | "frame" | "frame_error" | "complete" | "error";
  progress?: number;
  message?: string;
  frame_idx?: number;
  timestamp?: number;
  detections?: DamageDetection[];
  condition_general?: string;
  requires_immediate_attention?: boolean;
  error?: boolean;
  total_damages?: number;
  critical_count?: number;
  frames_processed?: number;
  total_frames?: number;
  report_id?: string;
  summary?: {
    session_id: string;
    total_frames_analyzed: number;
    frames_with_damage: number;
    total_detections: number;
    damages_by_type: Record<string, number>;
    damages_by_severity: Record<string, number>;
    critical_count: number;
    avg_confidence: number;
    avg_area_affected: number;
  };
}

export interface HealthData {
  status: string;
  nim_api_reachable: boolean;
  model_vlm: string;
  model_llm: string;
}

export interface SessionsListResponse {
  sessions: SessionInfo[];
  total: number;
  limit: number;
  offset: number;
}

// All API calls use relative paths to Next.js API routes

/**
 * Upload pre-extracted frames (client-side extraction).
 * This avoids uploading the full video file — only tiny JPEG frames are sent.
 * Total payload is typically ~6-12KB instead of hundreds of MB.
 */
export async function uploadFrames(
  frames: Array<{
    blob: Blob;
    base64: string;
    frameIdx: number;
    timestampSec: number;
    sizeBytes: number;
  }>,
  metadata: {
    durationSec: number;
    width: number;
    height: number;
    resolution: string;
  },
  videoFilename: string,
  fileSizeMb: number
): Promise<SessionCreateResponse> {
  const formData = new FormData();

  // Add metadata as JSON
  formData.append(
    "metadata",
    JSON.stringify({
      video_filename: videoFilename,
      file_size_mb: fileSizeMb,
      duration_sec: metadata.durationSec,
      fps: 1, // Since we're extracting at 1fps equivalent
      resolution: metadata.resolution,
      frame_count: frames.length,
    })
  );

  // Add each frame as a separate file + its metadata
  frames.forEach((frame, i) => {
    formData.append(`frame_${i}`, frame.blob, `frame_${i}.jpg`);
    formData.append(
      `frame_meta_${i}`,
      JSON.stringify({
        frame_idx: frame.frameIdx,
        timestamp_sec: frame.timestampSec,
        size_bytes: frame.sizeBytes,
      })
    );
  });

  console.log(
    `[UPLOAD] Uploading ${frames.length} frames (total ~${frames.reduce((a, f) => a + f.sizeBytes, 0)} bytes) instead of ${fileSizeMb.toFixed(1)}MB video`
  );

  try {
    const res = await fetch("/api/sessions", {
      method: "POST",
      body: formData,
    });

    if (!res.ok) {
      let errText: string;
      try {
        errText = await res.text();
      } catch {
        errText = `Server returned status ${res.status}`;
      }

      try {
        const errJson = JSON.parse(errText);
        throw new Error(errJson.error || errText);
      } catch (parseErr) {
        if (parseErr instanceof Error && parseErr.message !== errText) throw parseErr;
        throw new Error(errText.slice(0, 500));
      }
    }

    const result = await res.json();
    console.log(`[UPLOAD] Frames upload complete, session: ${result.session_id}`);
    return result;
  } catch (err) {
    if (err instanceof TypeError && err.message.includes("fetch")) {
      throw new Error("Network error during upload. Please try again.");
    }
    throw err;
  }
}

/**
 * Legacy upload — sends full video file.
 * Only used as fallback if client-side extraction fails.
 */
export async function uploadVideo(file: File): Promise<SessionCreateResponse> {
  const formData = new FormData();
  formData.append("video", file);

  // Use a long timeout for large uploads (5 minutes)
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5 * 60 * 1000);

  try {
    console.log(`[UPLOAD] Starting upload: ${file.name} (${(file.size / 1024 / 1024).toFixed(1)}MB)`);

    const res = await fetch("/api/sessions", {
      method: "POST",
      body: formData,
      signal: controller.signal,
    });

    if (!res.ok) {
      let errText: string;
      try {
        errText = await res.text();
      } catch {
        errText = `Server returned status ${res.status}`;
      }

      // Try to parse as JSON for a cleaner error
      try {
        const errJson = JSON.parse(errText);
        throw new Error(errJson.error || errText);
      } catch (parseErr) {
        if (parseErr instanceof Error && parseErr.message !== errText) throw parseErr;
        throw new Error(errText.slice(0, 500));
      }
    }

    const result = await res.json();
    console.log(`[UPLOAD] Upload complete, session: ${result.session_id}`);
    return result;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error("Upload timed out. The file may be too large. Please try a smaller video (under 200MB).");
    }
    if (err instanceof TypeError && err.message.includes("fetch")) {
      throw new Error("Network error during upload. The file may be too large for the server to accept. Please try a smaller video.");
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function listSessions(
  limit = 20,
  offset = 0
): Promise<SessionsListResponse> {
  const res = await fetch(`/api/sessions?limit=${limit}&offset=${offset}`);
  if (!res.ok) throw new Error("Failed to fetch sessions");
  return res.json();
}

export async function getSession(
  sessionId: string
): Promise<SessionInfo | null> {
  const res = await fetch(`/api/sessions/${sessionId}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("Failed to fetch session");
  return res.json();
}

export async function getReport(sessionId: string): Promise<ReportData> {
  const res = await fetch(`/api/sessions/${sessionId}/report`);
  if (!res.ok) throw new Error("Failed to fetch report");
  return res.json();
}

export async function getFrames(sessionId: string): Promise<FrameDetection[]> {
  const res = await fetch(`/api/sessions/${sessionId}/frames`);
  if (!res.ok) throw new Error("Failed to fetch frames");
  const data = await res.json();
  return data.frames;
}

export async function deleteSession(
  sessionId: string
): Promise<{ status: string }> {
  const res = await fetch(`/api/sessions/${sessionId}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error("Failed to delete session");
  return res.json();
}

export async function checkHealth(): Promise<HealthData> {
  const res = await fetch("/api/health");
  if (!res.ok) {
    return {
      status: "degraded",
      nim_api_reachable: false,
      model_vlm: "unknown",
      model_llm: "unknown",
    };
  }
  return res.json();
}

export function getSSEUrl(sessionId: string): string {
  return `/api/sessions/${sessionId}/stream`;
}

/**
 * Calculate asphalt paving cost estimate based on area
 * Uses piecewise linear pricing model:
 * - 100-1,000 sq ft: base $3,728.06 + $5.71/sq ft
 * - 1,000-5,000 sq ft: base $8,863.92 + $6.79/sq ft
 * - 5,000-8,000 sq ft: base $36,007.20 + $7.60/sq ft
 * - 8,000-12,000 sq ft: base $58,794.30 + $6.37/sq ft
 * - 12,000-16,000 sq ft: base $84,269.52 + $8.15/sq ft
 */
export function calculateAsphaltCost(lengthFt: number, widthFt: number): {
  area: number;
  cost: number;
  minArea: boolean;
  maxArea: boolean;
} {
  const rawArea = lengthFt * widthFt;
  const area = Math.min(Math.max(rawArea, 100), 16000);
  const minArea = rawArea < 100;
  const maxArea = rawArea > 16000;

  let cost: number;

  if (area <= 100) {
    cost = 3728.06;
  } else if (area <= 1000) {
    cost = 3728.06 + (area - 100) * ((8863.92 - 3728.06) / (1000 - 100));
  } else if (area <= 5000) {
    cost = 8863.92 + (area - 1000) * ((36007.20 - 8863.92) / (5000 - 1000));
  } else if (area <= 8000) {
    cost = 36007.20 + (area - 5000) * ((58794.30 - 36007.20) / (8000 - 5000));
  } else if (area <= 12000) {
    cost = 58794.30 + (area - 8000) * ((84269.52 - 58794.30) / (12000 - 8000));
  } else {
    cost = 84269.52 + (area - 12000) * ((116851.14 - 84269.52) / (16000 - 12000));
  }

  return { area, cost, minArea, maxArea };
}

/**
 * Cost per sq ft at each tier
 */
export const ASPHALT_PRICING_TIERS = [
  { min: 100, max: 1000, base: 3728.06, ratePerSqFt: (8863.92 - 3728.06) / (1000 - 100) },
  { min: 1000, max: 5000, base: 8863.92, ratePerSqFt: (36007.20 - 8863.92) / (5000 - 1000) },
  { min: 5000, max: 8000, base: 36007.20, ratePerSqFt: (58794.30 - 36007.20) / (8000 - 5000) },
  { min: 8000, max: 12000, base: 58794.30, ratePerSqFt: (84269.52 - 58794.30) / (12000 - 8000) },
  { min: 12000, max: 16000, base: 84269.52, ratePerSqFt: (116851.14 - 84269.52) / (16000 - 12000) },
];
