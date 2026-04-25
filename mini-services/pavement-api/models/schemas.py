from pydantic import BaseModel, Field
from enum import Enum
from typing import Optional


class DamageType(str, Enum):
    grieta_lineal = "grieta_lineal"
    grieta_cocodrilo = "grieta_cocodrilo"
    bache = "bache"
    desgaste = "desgaste"
    hundimiento = "hundimiento"
    sin_daño = "sin_daño"


class Severity(str, Enum):
    LEVE = "LEVE"
    MODERADO = "MODERADO"
    SEVERO = "SEVERO"
    CRITICO = "CRÍTICO"


class DamageDetection(BaseModel):
    tipo: str
    severidad: str
    confianza: float = Field(ge=0, le=1)
    area_afectada_pct: float = Field(ge=0, le=100)
    descripcion: str


class FrameAnalysis(BaseModel):
    frame_idx: int
    timestamp_sec: float
    daños_detectados: list[DamageDetection]
    condicion_general: str
    requiere_atencion_inmediata: bool
    nim_model_used: str
    processing_time_ms: int
    error: bool = False


class VideoMetadata(BaseModel):
    duration_sec: float
    fps: float
    resolution: str
    file_size_mb: float
    codec: Optional[str] = None


class SessionCreate(BaseModel):
    session_id: str
    total_frames_estimate: int


class SessionResponse(BaseModel):
    id: str
    video_filename: str
    status: str
    total_frames: Optional[int] = None
    duration_sec: Optional[float] = None
    created_at: str
    damage_count: Optional[int] = None


class ReportResponse(BaseModel):
    report_id: str
    session_id: str
    created_at: str
    markdown_text: str
    stats: dict


class FrameResponse(BaseModel):
    frame_idx: int
    timestamp_sec: float
    detections: list[dict]
    condition_general: str
    requires_immediate_attention: bool
    thumbnail_b64: Optional[str] = None


class HealthResponse(BaseModel):
    status: str
    nim_api_reachable: bool
    model_vlm: str
    model_llm: str
