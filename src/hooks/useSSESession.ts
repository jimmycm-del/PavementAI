"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { SSEEvent, getSSEUrl } from "@/lib/pavement-api";

interface SSESessionState {
  connected: boolean;
  progress: number;
  statusMessage: string;
  framesProcessed: number;
  totalFrames: number;
  totalDamages: number;
  criticalCount: number;
  frameEvents: SSEEvent[];
  completed: boolean;
  reportId: string | null;
  summary: SSEEvent["summary"] | null;
  error: string | null;
}

export function useSSESession(sessionId: string | null) {
  const [state, setState] = useState<SSESessionState>({
    connected: false,
    progress: 0,
    statusMessage: "",
    framesProcessed: 0,
    totalFrames: 0,
    totalDamages: 0,
    criticalCount: 0,
    frameEvents: [],
    completed: false,
    reportId: null,
    summary: null,
    error: null,
  });

  const eventSourceRef = useRef<EventSource | null>(null);

  const disconnect = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    setState((prev) => ({ ...prev, connected: false }));
  }, []);

  useEffect(() => {
    if (!sessionId) return;

    const url = getSSEUrl(sessionId);
    const es = new EventSource(url);
    eventSourceRef.current = es;

    es.onopen = () => {
      setState((prev) => ({ ...prev, connected: true, error: null }));
    };

    es.onmessage = (event) => {
      try {
        const data: SSEEvent = JSON.parse(event.data);

        switch (data.type) {
          case "status":
            setState((prev) => ({
              ...prev,
              progress: data.progress ?? prev.progress,
              statusMessage: data.message ?? "",
            }));
            break;

          case "frame":
            setState((prev) => ({
              ...prev,
              progress: data.progress ?? prev.progress,
              framesProcessed: data.frames_processed ?? prev.framesProcessed,
              totalFrames: data.total_frames ?? prev.totalFrames,
              totalDamages: data.total_damages ?? prev.totalDamages,
              criticalCount: data.critical_count ?? prev.criticalCount,
              frameEvents: [...prev.frameEvents, data].slice(-50),
            }));
            break;

          case "frame_error":
            setState((prev) => ({
              ...prev,
              progress: data.progress ?? prev.progress,
              framesProcessed: prev.framesProcessed + 1,
              frameEvents: [...prev.frameEvents, data].slice(-50),
            }));
            break;

          case "complete":
            setState((prev) => ({
              ...prev,
              progress: 100,
              completed: true,
              reportId: data.report_id ?? null,
              summary: data.summary ?? null,
            }));
            es.close();
            eventSourceRef.current = null;
            break;

          case "error":
            setState((prev) => ({
              ...prev,
              error: data.message ?? "Unknown error",
            }));
            es.close();
            eventSourceRef.current = null;
            break;
        }
      } catch (e) {
        console.error("Failed to parse SSE event:", e);
      }
    };

    es.onerror = () => {
      setState((prev) => ({ ...prev, connected: false }));
      // Don't close on error - let EventSource auto-reconnect
    };

    return () => {
      es.close();
      eventSourceRef.current = null;
    };
  }, [sessionId]);

  return { ...state, disconnect };
}
