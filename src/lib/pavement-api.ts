// Frontend API client - all requests go through Next.js API routes
// which proxy to the Python FastAPI backend on port 3030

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
  tipo: string;
  severidad: string;
  confianza: number;
  area_afectada_pct: number;
  descripcion: string;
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

export async function uploadVideo(file: File): Promise<SessionCreateResponse> {
  const formData = new FormData();
  formData.append("video", file);

  const res = await fetch("/api/sessions", {
    method: "POST",
    body: formData,
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(err);
  }

  return res.json();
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
