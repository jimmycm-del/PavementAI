import os
import sys
import uuid
import json
import logging
import shutil

# Ensure the pavement-api directory is in sys.path for imports
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from fastapi import FastAPI, UploadFile, File, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from typing import Optional
from dotenv import load_dotenv
from database.db import Database
from services.nim_client import NIMClient
from services.video_processor import VideoProcessor
from services.orchestrator import AnalysisOrchestrator
from models.schemas import (
    SessionCreate, SessionResponse, ReportResponse,
    FrameResponse, HealthResponse, VideoMetadata
)

# Load env
load_dotenv()

# Configure logging
logging.basicConfig(level=logging.INFO)

app = FastAPI(title="Pavement Inspector API", version="1.0.0")

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

UPLOAD_DIR = os.getenv("UPLOAD_DIR", "/tmp/pavement-sessions")
os.makedirs(UPLOAD_DIR, exist_ok=True)

db = Database()
nim_client = NIMClient()
video_processor = VideoProcessor()


@app.on_event("startup")
async def startup():
    await db.init()


@app.post("/api/sessions", response_model=SessionCreate)
async def create_session(video: UploadFile = File(...)):
    """Upload video and create new inspection session"""
    # Validate file extension
    allowed_ext = {".mp4", ".mov", ".avi", ".MP4", ".MOV", ".AVI"}
    ext = os.path.splitext(video.filename or "")[1]
    if ext not in allowed_ext:
        raise HTTPException(400, f"Invalid file extension: {ext}. Allowed: {allowed_ext}")

    session_id = str(uuid.uuid4())
    session_dir = os.path.join(UPLOAD_DIR, session_id)
    os.makedirs(session_dir, exist_ok=True)

    video_path = os.path.join(session_dir, f"video{ext}")

    # Save video file
    content = await video.read()
    file_size_mb = len(content) / (1024 * 1024)

    if file_size_mb > 500:
        raise HTTPException(400, "File too large. Max 500MB")

    with open(video_path, "wb") as f:
        f.write(content)

    # Get video metadata
    try:
        metadata = video_processor.get_video_metadata(video_path)
        if metadata["duration_sec"] > 600:  # 10 minutes
            os.remove(video_path)
            raise HTTPException(400, "Video too long. Max 10 minutes")
    except ValueError as e:
        if os.path.exists(video_path):
            os.remove(video_path)
        raise HTTPException(400, str(e))
    except HTTPException:
        raise
    except Exception as e:
        if os.path.exists(video_path):
            os.remove(video_path)
        raise HTTPException(400, f"Could not read video metadata: {str(e)}")

    # Estimate total frames
    estimated_frames = min(
        int(metadata["duration_sec"] * int(os.getenv("FRAME_EXTRACTION_FPS", "2"))),
        60
    )

    # Save session to DB
    await db.create_session(
        session_id=session_id,
        video_filename=video.filename or "video.mp4",
        video_path=video_path,
        duration_sec=metadata["duration_sec"],
        fps_original=metadata["fps"],
        resolution=metadata["resolution"],
        file_size_mb=file_size_mb
    )

    return SessionCreate(
        session_id=session_id,
        total_frames_estimate=estimated_frames
    )


@app.get("/api/sessions/{session_id}/stream")
async def stream_session(session_id: str):
    """SSE stream for real-time analysis progress"""
    session = await db.get_session(session_id)
    if not session:
        raise HTTPException(404, "Session not found")

    orchestrator = AnalysisOrchestrator()

    async def event_generator():
        async for event in orchestrator.run_session(session["video_path"], session_id):
            yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no"
        }
    )


@app.get("/api/sessions/{session_id}/report")
async def get_report(session_id: str):
    """Get the complete report for a session"""
    report = await db.get_report_by_session(session_id)
    if not report:
        raise HTTPException(404, "Report not found")
    return report


@app.get("/api/sessions")
async def list_sessions(limit: int = 20, offset: int = 0):
    """List all sessions with pagination"""
    sessions = await db.list_sessions(limit, offset)
    total = await db.count_sessions()
    return {"sessions": sessions, "total": total, "limit": limit, "offset": offset}


@app.get("/api/sessions/{session_id}/frames")
async def get_frames(session_id: str):
    """Get all frames with detections for a session"""
    session = await db.get_session(session_id)
    if not session:
        raise HTTPException(404, "Session not found")
    frames = await db.get_frame_detections(session_id)
    return {"frames": frames, "session_id": session_id}


@app.delete("/api/sessions/{session_id}")
async def delete_session(session_id: str):
    """Delete a session and its data"""
    session = await db.get_session(session_id)
    if not session:
        raise HTTPException(404, "Session not found")

    # Delete video files
    session_dir = os.path.join(UPLOAD_DIR, session_id)
    if os.path.exists(session_dir):
        shutil.rmtree(session_dir)

    # Delete DB records
    await db.delete_session(session_id)
    return {"status": "deleted", "session_id": session_id}


@app.get("/health")
async def health_check():
    """Check API health and NIM connectivity"""
    nim_reachable = await nim_client.check_health()
    return HealthResponse(
        status="healthy" if nim_reachable else "degraded",
        nim_api_reachable=nim_reachable,
        model_vlm=os.getenv("VLM_MODEL", "meta/llama-4-scout-17b-16e-instruct"),
        model_llm=os.getenv("LLM_MODEL", "meta/llama-3.3-70b-instruct")
    )


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=3030)
