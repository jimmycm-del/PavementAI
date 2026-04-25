import aiosqlite
import json
import os
from datetime import datetime, timezone
from typing import Optional


DB_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "pavement.db")


class Database:
    def __init__(self, db_path: str = DB_PATH):
        self.db_path = db_path

    async def init(self):
        """Create tables if they don't exist."""
        async with aiosqlite.connect(self.db_path) as db:
            await db.executescript("""
                CREATE TABLE IF NOT EXISTS sessions (
                    id TEXT PRIMARY KEY,
                    video_filename TEXT,
                    video_path TEXT,
                    status TEXT DEFAULT 'PENDING',
                    total_frames INTEGER,
                    duration_sec REAL,
                    fps_original REAL,
                    resolution TEXT,
                    file_size_mb REAL,
                    created_at TEXT,
                    updated_at TEXT
                );

                CREATE TABLE IF NOT EXISTS frame_detections (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id TEXT,
                    frame_idx INTEGER,
                    timestamp_sec REAL,
                    detections_json TEXT,
                    condition_general TEXT,
                    requires_immediate_attention INTEGER DEFAULT 0,
                    nim_model_used TEXT,
                    processing_time_ms INTEGER,
                    error INTEGER DEFAULT 0,
                    frame_thumbnail_b64 TEXT,
                    created_at TEXT,
                    FOREIGN KEY (session_id) REFERENCES sessions(id)
                );

                CREATE TABLE IF NOT EXISTS reports (
                    id TEXT PRIMARY KEY,
                    session_id TEXT,
                    markdown_text TEXT,
                    total_frames_analyzed INTEGER,
                    frames_with_damage INTEGER,
                    damages_by_type_json TEXT,
                    damages_by_severity_json TEXT,
                    critical_frames_json TEXT,
                    created_at TEXT,
                    FOREIGN KEY (session_id) REFERENCES sessions(id)
                );

                CREATE INDEX IF NOT EXISTS idx_frame_detections_session
                    ON frame_detections(session_id);

                CREATE INDEX IF NOT EXISTS idx_reports_session
                    ON reports(session_id);
            """)
            await db.commit()

    async def create_session(
        self,
        session_id: str,
        video_filename: str,
        video_path: str,
        duration_sec: float,
        fps_original: float,
        resolution: str,
        file_size_mb: float,
    ):
        """Insert a new session record."""
        now = datetime.now(timezone.utc).isoformat()
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                """
                INSERT INTO sessions (id, video_filename, video_path, status, duration_sec, fps_original, resolution, file_size_mb, created_at, updated_at)
                VALUES (?, ?, ?, 'PENDING', ?, ?, ?, ?, ?, ?)
                """,
                (session_id, video_filename, video_path, duration_sec, fps_original, resolution, file_size_mb, now, now),
            )
            await db.commit()

    async def get_session(self, session_id: str) -> Optional[dict]:
        """Get a session by ID."""
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            async with db.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)) as cursor:
                row = await cursor.fetchone()
                if row:
                    return dict(row)
                return None

    async def update_session_status(self, session_id: str, status: str):
        """Update the status of a session."""
        now = datetime.now(timezone.utc).isoformat()
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                "UPDATE sessions SET status = ?, updated_at = ? WHERE id = ?",
                (status, now, session_id),
            )
            await db.commit()

    async def update_session_frames(self, session_id: str, total_frames: int):
        """Update the total frames count for a session."""
        now = datetime.now(timezone.utc).isoformat()
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                "UPDATE sessions SET total_frames = ?, updated_at = ? WHERE id = ?",
                (total_frames, now, session_id),
            )
            await db.commit()

    async def save_frame_detection(
        self,
        session_id: str,
        frame_idx: int,
        timestamp_sec: float,
        detections: list,
        condition_general: str,
        requires_immediate_attention: bool,
        nim_model_used: str,
        processing_time_ms: int,
        error: bool,
        thumbnail_b64: str,
    ):
        """Save a frame detection result."""
        now = datetime.now(timezone.utc).isoformat()
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                """
                INSERT INTO frame_detections
                    (session_id, frame_idx, timestamp_sec, detections_json, condition_general,
                     requires_immediate_attention, nim_model_used, processing_time_ms, error,
                     frame_thumbnail_b64, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    session_id,
                    frame_idx,
                    timestamp_sec,
                    json.dumps(detections, ensure_ascii=False),
                    condition_general,
                    1 if requires_immediate_attention else 0,
                    nim_model_used,
                    processing_time_ms,
                    1 if error else 0,
                    thumbnail_b64,
                    now,
                ),
            )
            await db.commit()

    async def get_frame_detections(self, session_id: str) -> list[dict]:
        """Get all frame detections for a session."""
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            async with db.execute(
                "SELECT * FROM frame_detections WHERE session_id = ? ORDER BY frame_idx",
                (session_id,),
            ) as cursor:
                rows = await cursor.fetchall()
                results = []
                for row in rows:
                    d = dict(row)
                    # Parse the detections_json back to a Python list
                    if d.get("detections_json"):
                        try:
                            d["detections"] = json.loads(d["detections_json"])
                        except json.JSONDecodeError:
                            d["detections"] = []
                    else:
                        d["detections"] = []
                    d["requires_immediate_attention"] = bool(d.get("requires_immediate_attention", 0))
                    d["error"] = bool(d.get("error", 0))
                    results.append(d)
                return results

    async def save_report(
        self,
        report_id: str,
        session_id: str,
        markdown_text: str,
        total_frames_analyzed: int,
        frames_with_damage: int,
        damages_by_type: dict,
        damages_by_severity: dict,
        critical_frames: list,
    ):
        """Save a generated report."""
        now = datetime.now(timezone.utc).isoformat()
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                """
                INSERT INTO reports
                    (id, session_id, markdown_text, total_frames_analyzed, frames_with_damage,
                     damages_by_type_json, damages_by_severity_json, critical_frames_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    report_id,
                    session_id,
                    markdown_text,
                    total_frames_analyzed,
                    frames_with_damage,
                    json.dumps(damages_by_type, ensure_ascii=False),
                    json.dumps(damages_by_severity, ensure_ascii=False),
                    json.dumps(critical_frames, ensure_ascii=False),
                    now,
                ),
            )
            await db.commit()

    async def get_report_by_session(self, session_id: str) -> Optional[dict]:
        """Get the report for a session."""
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            async with db.execute(
                "SELECT * FROM reports WHERE session_id = ? ORDER BY created_at DESC LIMIT 1",
                (session_id,),
            ) as cursor:
                row = await cursor.fetchone()
                if row:
                    d = dict(row)
                    # Parse JSON fields
                    for field in ("damages_by_type_json", "damages_by_severity_json", "critical_frames_json"):
                        if d.get(field):
                            try:
                                key = field.replace("_json", "")
                                d[key] = json.loads(d[field])
                            except json.JSONDecodeError:
                                d[field.replace("_json", "")] = {}
                        else:
                            d[field.replace("_json", "")] = {}
                    return d
                return None

    async def list_sessions(self, limit: int = 20, offset: int = 0) -> list[dict]:
        """List sessions with pagination."""
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            async with db.execute(
                "SELECT * FROM sessions ORDER BY created_at DESC LIMIT ? OFFSET ?",
                (limit, offset),
            ) as cursor:
                rows = await cursor.fetchall()
                results = []
                for row in rows:
                    d = dict(row)
                    # Count damage detections for this session
                    async with db.execute(
                        "SELECT COUNT(*) as cnt FROM frame_detections WHERE session_id = ? AND error = 0",
                        (d["id"],),
                    ) as cnt_cursor:
                        cnt_row = await cnt_cursor.fetchone()
                        d["damage_count"] = dict(cnt_row)["cnt"] if cnt_row else 0
                    results.append(d)
                return results

    async def count_sessions(self) -> int:
        """Count total sessions."""
        async with aiosqlite.connect(self.db_path) as db:
            async with db.execute("SELECT COUNT(*) as cnt FROM sessions") as cursor:
                row = await cursor.fetchone()
                return row[0] if row else 0

    async def delete_session(self, session_id: str):
        """Delete a session and all related data."""
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute("DELETE FROM frame_detections WHERE session_id = ?", (session_id,))
            await db.execute("DELETE FROM reports WHERE session_id = ?", (session_id,))
            await db.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
            await db.commit()
