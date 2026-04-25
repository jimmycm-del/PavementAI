import asyncio
import json
import logging
import uuid
from typing import AsyncGenerator
from services.video_processor import VideoProcessor
from services.nim_client import NIMClient
from database.db import Database

logger = logging.getLogger(__name__)


class AnalysisOrchestrator:
    def __init__(self):
        self.video_processor = VideoProcessor()
        self.nim_client = NIMClient()
        self.db = Database()

    async def run_session(self, video_path: str, session_id: str) -> AsyncGenerator[dict, None]:
        """Run complete analysis session, yielding SSE events"""
        try:
            # Update session status
            await self.db.update_session_status(session_id, "PROCESSING")

            # Extract frames
            yield {
                "type": "status",
                "message": "Extrayendo frames del video...",
                "progress": 0
            }

            frames = self.video_processor.extract_frames(video_path)
            total_frames = len(frames)

            # Update session with frame count
            await self.db.update_session_frames(session_id, total_frames)

            yield {
                "type": "status",
                "message": f"Se extrajeron {total_frames} frames. Iniciando análisis con IA...",
                "progress": 5
            }

            # Process frames concurrently with semaphore
            all_detections = []
            critical_count = 0

            for i, frame in enumerate(frames):
                try:
                    result = await self.nim_client.analyze_frame(
                        frame.base64_jpg,
                        frame_idx=frame.frame_idx,
                        timestamp_sec=frame.timestamp
                    )

                    # Save frame detection to DB
                    await self.db.save_frame_detection(
                        session_id=session_id,
                        frame_idx=frame.frame_idx,
                        timestamp_sec=frame.timestamp,
                        detections=result.get("daños_detectados", []),
                        condition_general=result.get("condicion_general", "DESCONOCIDA"),
                        requires_immediate_attention=result.get("requiere_atencion_inmediata", False),
                        nim_model_used=result.get("nim_model_used", ""),
                        processing_time_ms=result.get("processing_time_ms", 0),
                        error=result.get("error", False),
                        thumbnail_b64=frame.thumbnail_b64
                    )

                    all_detections.extend(result.get("daños_detectados", []))
                    if result.get("requiere_atencion_inmediata", False):
                        critical_count += 1

                    progress = int(5 + (i + 1) / total_frames * 80)

                    yield {
                        "type": "frame",
                        "progress": progress,
                        "frame_idx": frame.frame_idx,
                        "timestamp": frame.timestamp,
                        "detections": result.get("daños_detectados", []),
                        "condition_general": result.get("condicion_general", "DESCONOCIDA"),
                        "requires_immediate_attention": result.get("requiere_atencion_inmediata", False),
                        "error": result.get("error", False),
                        "total_damages": len(all_detections),
                        "critical_count": critical_count,
                        "frames_processed": i + 1,
                        "total_frames": total_frames
                    }

                except Exception as e:
                    logger.error(f"Error analyzing frame {frame.frame_idx}: {e}")
                    yield {
                        "type": "frame_error",
                        "frame_idx": frame.frame_idx,
                        "error": str(e),
                        "progress": int(5 + (i + 1) / total_frames * 80)
                    }

            # Aggregate statistics
            yield {
                "type": "status",
                "message": "Generando reporte ejecutivo...",
                "progress": 90
            }

            damages_by_type = {}
            damages_by_severity = {}
            for d in all_detections:
                tipo = d.get("tipo", "sin_daño")
                severidad = d.get("severidad", "LEVE")
                damages_by_type[tipo] = damages_by_type.get(tipo, 0) + 1
                damages_by_severity[severidad] = damages_by_severity.get(severidad, 0) + 1

            frames_with_damage = len([d for d in all_detections if d.get("tipo") != "sin_daño"])

            session_summary = {
                "session_id": session_id,
                "total_frames_analyzed": total_frames,
                "frames_with_damage": frames_with_damage,
                "total_detections": len(all_detections),
                "damages_by_type": damages_by_type,
                "damages_by_severity": damages_by_severity,
                "critical_count": critical_count,
                "avg_confidence": sum(d.get("confianza", 0) for d in all_detections) / len(all_detections) if all_detections else 0,
                "avg_area_affected": sum(d.get("area_afectada_pct", 0) for d in all_detections) / len(all_detections) if all_detections else 0
            }

            # Generate report with LLM
            try:
                report_markdown = await self.nim_client.generate_report(session_summary)
            except Exception as e:
                logger.error(f"Error generating report: {e}")
                report_markdown = f"## Error al generar reporte\n\nNo se pudo generar el reporte ejecutivo. Error: {str(e)}\n\n### Resumen de datos\n\n```json\n{json.dumps(session_summary, indent=2, ensure_ascii=False)}\n```"

            # Save report
            report_id = str(uuid.uuid4())
            critical_frames = []  # Could extract from DB
            await self.db.save_report(
                report_id=report_id,
                session_id=session_id,
                markdown_text=report_markdown,
                total_frames_analyzed=total_frames,
                frames_with_damage=frames_with_damage,
                damages_by_type=damages_by_type,
                damages_by_severity=damages_by_severity,
                critical_frames=critical_frames
            )

            # Update session status
            await self.db.update_session_status(session_id, "COMPLETED")

            yield {
                "type": "complete",
                "progress": 100,
                "report_id": report_id,
                "summary": session_summary
            }

        except Exception as e:
            logger.error(f"Session {session_id} failed: {e}")
            await self.db.update_session_status(session_id, "FAILED")
            yield {
                "type": "error",
                "message": str(e),
                "progress": -1
            }
