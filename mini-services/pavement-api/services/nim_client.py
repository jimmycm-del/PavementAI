import httpx
import json
import asyncio
import time
import logging
import re
import os
from typing import Optional

logger = logging.getLogger(__name__)

FRAME_ANALYSIS_PROMPT = """Eres un experto en ingeniería de pavimento. Analiza esta imagen y detecta daños en la superficie vial. Para cada daño encontrado, responde ÚNICAMENTE con un JSON válido con esta estructura exacta (sin texto adicional, sin markdown, sin ```json):

{
  "daños_detectados": [
    {
      "tipo": "grieta_lineal|grieta_cocodrilo|bache|desgaste|hundimiento|sin_daño",
      "severidad": "LEVE|MODERADO|SEVERO|CRÍTICO",
      "confianza": 0.85,
      "area_afectada_pct": 15,
      "descripcion": "descripción breve en español"
    }
  ],
  "condicion_general": "BUENA|REGULAR|MALA|MUY_MALA",
  "requiere_atencion_inmediata": false
}

Si no hay daños visibles, retorna daños_detectados: [] y condicion_general: "BUENA"."""

REPORT_SYSTEM_PROMPT = """Eres un ingeniero civil experto en pavimentos. Recibirás el resumen de una inspección de video y debes generar un reporte técnico ejecutivo en español con estas secciones exactas:

## RESUMEN EJECUTIVO
## HALLAZGOS PRINCIPALES
## DISTRIBUCIÓN DE DAÑOS (tabla markdown)
## RECOMENDACIONES PRIORITARIAS
## ESTIMADO DE COSTOS DE REPARACIÓN
## CONCLUSIÓN

Usa lenguaje técnico pero accesible. Incluye cantidades específicas (metros lineales estimados, % de área afectada). Para costos usa rangos en USD/m² típicos de la industria."""


class NIMAPIError(Exception):
    pass


class NIMClient:
    def __init__(self):
        self.base_url = os.getenv("NIM_BASE_URL", "https://integrate.api.nvidia.com/v1")
        self.api_key = os.getenv("NVIDIA_API_KEY", "")
        self.vlm_model = os.getenv("VLM_MODEL", "meta/llama-4-scout-17b-16e-instruct")
        self.llm_model = os.getenv("LLM_MODEL", "meta/llama-3.3-70b-instruct")
        self.fallback_vlm = os.getenv("FALLBACK_VLM", "meta/llama-3.2-11b-vision-instruct")
        self.max_concurrent = int(os.getenv("MAX_CONCURRENT_NIM_CALLS", "3"))
        self._semaphore = asyncio.Semaphore(self.max_concurrent)

    def _headers(self):
        return {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json"
        }

    async def analyze_frame(self, frame_b64: str, frame_idx: int = 0, timestamp_sec: float = 0.0) -> dict:
        """Analyze a single frame using VLM model"""
        start_time = time.time()
        model_used = self.vlm_model

        payload = {
            "model": model_used,
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": FRAME_ANALYSIS_PROMPT},
                        {
                            "type": "image_url",
                            "image_url": {"url": f"data:image/jpeg;base64,{frame_b64}"}
                        }
                    ]
                }
            ],
            "max_tokens": 512,
            "temperature": 0.1
        }

        async with self._semaphore:
            result = await self._with_retry(self._call_nim, payload)

        processing_time_ms = int((time.time() - start_time) * 1000)

        # Parse the response
        try:
            content = result["choices"][0]["message"]["content"]
            # Try to extract JSON from the response
            parsed = self._parse_json_response(content)
            return {
                "frame_idx": frame_idx,
                "timestamp_sec": timestamp_sec,
                "daños_detectados": parsed.get("daños_detectados", []),
                "condicion_general": parsed.get("condicion_general", "DESCONOCIDA"),
                "requiere_atencion_inmediata": parsed.get("requiere_atencion_inmediata", False),
                "nim_model_used": model_used,
                "processing_time_ms": processing_time_ms,
                "error": False
            }
        except Exception as e:
            logger.error(f"Failed to parse VLM response for frame {frame_idx}: {e}")
            return {
                "frame_idx": frame_idx,
                "timestamp_sec": timestamp_sec,
                "daños_detectados": [],
                "condicion_general": "DESCONOCIDA",
                "requiere_atencion_inmediata": False,
                "nim_model_used": model_used,
                "processing_time_ms": processing_time_ms,
                "error": True,
                "error_message": str(e)
            }

    async def generate_report(self, session_summary: dict) -> str:
        """Generate executive report using LLM model"""
        summary_text = json.dumps(session_summary, indent=2, ensure_ascii=False)

        payload = {
            "model": self.llm_model,
            "messages": [
                {"role": "system", "content": REPORT_SYSTEM_PROMPT},
                {"role": "user", "content": f"Aquí está el resumen de la inspección de pavimento:\n\n{summary_text}"}
            ],
            "max_tokens": 2000,
            "temperature": 0.3
        }

        result = await self._with_retry(self._call_nim, payload)
        return result["choices"][0]["message"]["content"]

    async def _call_nim(self, payload: dict) -> dict:
        """Make API call to NIM endpoint"""
        model = payload.get("model", "")
        async with httpx.AsyncClient(timeout=60.0) as client:
            response = await client.post(
                f"{self.base_url}/chat/completions",
                headers=self._headers(),
                json=payload
            )
            if response.status_code == 429:
                raise NIMAPIError(f"Rate limited for model {model}")
            if response.status_code != 200:
                raise NIMAPIError(f"NIM API error: {response.status_code} - {response.text}")
            return response.json()

    async def _with_retry(self, fn, payload, max_retries=3):
        """Exponential backoff retry with fallback model"""
        last_error = None
        for attempt in range(max_retries):
            try:
                return await fn(payload)
            except NIMAPIError as e:
                last_error = e
                if "429" in str(e) and attempt == 1:
                    # Switch to fallback VLM on rate limit
                    if "messages" in payload and payload.get("model") == self.vlm_model:
                        logger.warning(f"Rate limited, switching to fallback VLM: {self.fallback_vlm}")
                        payload["model"] = self.fallback_vlm
                wait_time = 2 ** attempt
                logger.warning(f"Retry {attempt+1}/{max_retries} after {wait_time}s: {e}")
                await asyncio.sleep(wait_time)
        raise NIMAPIError(f"Max retries exceeded: {last_error}")

    def _parse_json_response(self, content: str) -> dict:
        """Parse JSON from VLM response, handling various formats"""
        # Try direct parse first
        try:
            return json.loads(content)
        except json.JSONDecodeError:
            pass

        # Try to extract JSON from markdown code blocks
        json_match = re.search(r'```(?:json)?\s*\n?(.*?)\n?\s*```', content, re.DOTALL)
        if json_match:
            try:
                return json.loads(json_match.group(1))
            except json.JSONDecodeError:
                pass

        # Try to find JSON object in text
        brace_match = re.search(r'\{.*\}', content, re.DOTALL)
        if brace_match:
            try:
                return json.loads(brace_match.group())
            except json.JSONDecodeError:
                pass

        raise ValueError(f"Could not parse JSON from response: {content[:200]}")

    async def check_health(self) -> bool:
        """Check if NIM API is reachable"""
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                response = await client.get(
                    f"{self.base_url}/models",
                    headers=self._headers()
                )
                return response.status_code == 200
        except Exception:
            return False
