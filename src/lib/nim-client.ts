import { NextResponse } from "next/server";

const NIM_BASE_URL = "https://integrate.api.nvidia.com/v1";

const FRAME_ANALYSIS_PROMPT = `Eres un experto en ingeniería de pavimento. Analiza esta imagen y detecta daños en la superficie vial. Para cada daño encontrado, responde ÚNICAMENTE con un JSON válido con esta estructura exacta (sin texto adicional, sin markdown, sin \`\`\`json):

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

Si no hay daños visibles, retorna daños_detectados: [] y condicion_general: "BUENA".`;

const REPORT_SYSTEM_PROMPT = `Eres un ingeniero civil experto en pavimentos. Recibirás el resumen de una inspección de video y debes generar un reporte técnico ejecutivo en español con estas secciones exactas:

## RESUMEN EJECUTIVO
## HALLAZGOS PRINCIPALES
## DISTRIBUCIÓN DE DAÑOS (tabla markdown)
## RECOMENDACIONES PRIORITARIAS
## ESTIMADO DE COSTOS DE REPARACIÓN
## CONCLUSIÓN

Usa lenguaje técnico pero accesible. Incluye cantidades específicas (metros lineales estimados, % de área afectada). Para costos usa rangos en USD/m² típicos de la industria.`;

function getApiKey(): string {
  return process.env.NVIDIA_API_KEY || "";
}

function getVlmModel(): string {
  return process.env.VLM_MODEL || "meta/llama-4-scout-17b-16e-instruct";
}

function getLlmModel(): string {
  return process.env.LLM_MODEL || "meta/llama-3.3-70b-instruct";
}

function getFallbackVlm(): string {
  return process.env.FALLBACK_VLM || "meta/llama-3.2-11b-vision-instruct";
}

export interface NIMAnalysisResult {
  frame_idx: number;
  timestamp_sec: number;
  daños_detectados: Array<{
    tipo: string;
    severidad: string;
    confianza: number;
    area_afectada_pct: number;
    descripcion: string;
  }>;
  condicion_general: string;
  requiere_atencion_inmediata: boolean;
  nim_model_used: string;
  processing_time_ms: number;
  error: boolean;
  error_message?: string;
}

function parseJsonResponse(content: string): Record<string, unknown> {
  // Try direct parse
  try {
    return JSON.parse(content);
  } catch {
    // continue
  }

  // Try to extract JSON from markdown code blocks
  const codeBlockMatch = content.match(/```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/);
  if (codeBlockMatch) {
    try {
      return JSON.parse(codeBlockMatch[1]);
    } catch {
      // continue
    }
  }

  // Try to find JSON object in text
  const braceMatch = content.match(/\{[\s\S]*\}/);
  if (braceMatch) {
    try {
      return JSON.parse(braceMatch[0]);
    } catch {
      // continue
    }
  }

  throw new Error(`Could not parse JSON from response: ${content.slice(0, 200)}`);
}

export async function analyzeFrame(
  frameB64: string,
  frameIdx: number,
  timestampSec: number
): Promise<NIMAnalysisResult> {
  const startTime = Date.now();
  const apiKey = getApiKey();
  let modelUsed = getVlmModel();

  if (!apiKey) {
    return {
      frame_idx: frameIdx,
      timestamp_sec: timestampSec,
      daños_detectados: [],
      condicion_general: "DESCONOCIDA",
      requiere_atencion_inmediata: false,
      nim_model_used: "none",
      processing_time_ms: 0,
      error: true,
      error_message: "NVIDIA_API_KEY not configured",
    };
  }

  const payload = {
    model: modelUsed,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: FRAME_ANALYSIS_PROMPT },
          {
            type: "image_url",
            image_url: { url: `data:image/jpeg;base64,${frameB64}` },
          },
        ],
      },
    ],
    max_tokens: 512,
    temperature: 0.1,
  };

  // Retry with exponential backoff
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${NIM_BASE_URL}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      if (res.status === 429) {
        // Rate limited - switch to fallback on 2nd attempt
        if (attempt === 1) {
          modelUsed = getFallbackVlm();
          payload.model = modelUsed;
        }
        const waitTime = Math.pow(2, attempt) * 1000;
        await new Promise((resolve) => setTimeout(resolve, waitTime));
        continue;
      }

      if (!res.ok) {
        const errorText = await res.text();
        throw new Error(`NIM API error: ${res.status} - ${errorText}`);
      }

      const data = await res.json();
      const content = data.choices?.[0]?.message?.content || "";
      const parsed = parseJsonResponse(content);
      const processingTimeMs = Date.now() - startTime;

      return {
        frame_idx: frameIdx,
        timestamp_sec: timestampSec,
        daños_detectados: (parsed as Record<string, unknown>).daños_detectados as NIMAnalysisResult["daños_detectados"] || [],
        condicion_general: ((parsed as Record<string, unknown>).condicion_general as string) || "DESCONOCIDA",
        requiere_atencion_inmediata: ((parsed as Record<string, unknown>).requiere_atencion_inmediata as boolean) || false,
        nim_model_used: modelUsed,
        processing_time_ms: processingTimeMs,
        error: false,
      };
    } catch (e) {
      lastError = e instanceof Error ? e : new Error(String(e));
      const waitTime = Math.pow(2, attempt) * 1000;
      await new Promise((resolve) => setTimeout(resolve, waitTime));
    }
  }

  const processingTimeMs = Date.now() - startTime;
  return {
    frame_idx: frameIdx,
    timestamp_sec: timestampSec,
    daños_detectados: [],
    condicion_general: "DESCONOCIDA",
    requiere_atencion_inmediata: false,
    nim_model_used: modelUsed,
    processing_time_ms: processingTimeMs,
    error: true,
    error_message: lastError?.message || "Max retries exceeded",
  };
}

export async function generateReport(sessionSummary: Record<string, unknown>): Promise<string> {
  const apiKey = getApiKey();
  const llmModel = getLlmModel();

  if (!apiKey) {
    return `## Error\n\nNVIDIA_API_KEY not configured. Please set it in your .env file.\n\n### Data Summary\n\n\`\`\`json\n${JSON.stringify(sessionSummary, null, 2)}\n\`\`\``;
  }

  const summaryText = JSON.stringify(sessionSummary, null, 2);

  const payload = {
    model: llmModel,
    messages: [
      { role: "system", content: REPORT_SYSTEM_PROMPT },
      {
        role: "user",
        content: `Aquí está el resumen de la inspección de pavimento:\n\n${summaryText}`,
      },
    ],
    max_tokens: 2000,
    temperature: 0.3,
  };

  // Retry
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${NIM_BASE_URL}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      if (res.status === 429) {
        const waitTime = Math.pow(2, attempt) * 1000;
        await new Promise((resolve) => setTimeout(resolve, waitTime));
        continue;
      }

      if (!res.ok) {
        throw new Error(`NIM API error: ${res.status}`);
      }

      const data = await res.json();
      return data.choices?.[0]?.message?.content || "Error: No content in response";
    } catch (e) {
      if (attempt === 2) {
        const errMsg = e instanceof Error ? e.message : String(e);
        return `## Error al generar reporte\n\n${errMsg}\n\n### Data Summary\n\n\`\`\`json\n${summaryText}\n\`\`\``;
      }
      const waitTime = Math.pow(2, attempt) * 1000;
      await new Promise((resolve) => setTimeout(resolve, waitTime));
    }
  }

  return "## Error\n\nMax retries exceeded for report generation.";
}

export async function checkNimHealth(): Promise<boolean> {
  const apiKey = getApiKey();
  if (!apiKey) return false;

  try {
    const res = await fetch(`${NIM_BASE_URL}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export { FRAME_ANALYSIS_PROMPT, REPORT_SYSTEM_PROMPT };
