"use client";

import { useState, useEffect, useCallback, useRef } from "react";

interface ProgressData {
  status: string;
  progress: number;
  message: string;
  frames_processed: number;
  total_frames: number;
  total_damages: number;
  critical_count: number;
  recent_frames: Array<{
    frame_idx: number;
    timestamp: number;
    detections: Array<{
      type: string;
      severity: string;
      confidence: number;
      affected_area_pct: number;
      description: string;
    }>;
    condition_general: string;
    requires_immediate_attention: boolean;
    error: boolean;
  }>;
  report_id: string | null;
}

interface PollingSessionState {
  progress: number;
  statusMessage: string;
  framesProcessed: number;
  totalFrames: number;
  totalDamages: number;
  criticalCount: number;
  frameEvents: ProgressData["recent_frames"];
  completed: boolean;
  reportId: string | null;
  error: string | null;
  processing: boolean;
}

export function useSSESession(sessionId: string | null) {
  const [state, setState] = useState<PollingSessionState>({
    progress: 0,
    statusMessage: "",
    framesProcessed: 0,
    totalFrames: 0,
    totalDamages: 0,
    criticalCount: 0,
    frameEvents: [],
    completed: false,
    reportId: null,
    error: null,
    processing: false,
  });

  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const processingStartedRef = useRef(false);

  const stopPolling = useCallback(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  // Poll the progress endpoint
  useEffect(() => {
    if (!sessionId) return;

    // Start processing by calling the stream endpoint
    if (!processingStartedRef.current) {
      processingStartedRef.current = true;
      fetch(`/api/sessions/${sessionId}/stream`, { method: "POST" })
        .then((res) => res.json())
        .then((data) => {
          console.log("[POLL] Processing started:", data);
          setState((prev) => ({ ...prev, processing: true }));
        })
        .catch((e) => {
          console.error("[POLL] Failed to start processing:", e);
          // Try GET as fallback
          fetch(`/api/sessions/${sessionId}/stream`)
            .then((res) => res.json())
            .catch(() => {});
          setState((prev) => ({ ...prev, processing: true }));
        });
    }

    // Poll every 2 seconds
    const poll = async () => {
      try {
        const res = await fetch(`/api/sessions/${sessionId}/progress`);
        if (!res.ok) return;

        const data: ProgressData = await res.json();

        setState((prev) => {
          const newFrameEvents = [...data.recent_frames].reverse();
          
          return {
            ...prev,
            progress: data.progress,
            statusMessage: data.message,
            framesProcessed: data.frames_processed,
            totalFrames: data.total_frames,
            totalDamages: data.total_damages,
            criticalCount: data.critical_count,
            frameEvents: newFrameEvents,
            completed: data.status === "COMPLETED",
            reportId: data.report_id,
            error: data.status === "FAILED" ? data.message : null,
            processing: data.status === "PROCESSING",
          };
        });

        // Stop polling when done
        if (data.status === "COMPLETED" || data.status === "FAILED") {
          stopPolling();
        }
      } catch (e) {
        console.error("[POLL] Error fetching progress:", e);
      }
    };

    // Initial poll
    poll();

    // Start polling interval
    intervalRef.current = setInterval(poll, 2000);

    return () => {
      stopPolling();
    };
  }, [sessionId, stopPolling]);

  return { ...state, disconnect: stopPolling };
}
