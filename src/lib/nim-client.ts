import { NextResponse } from "next/server";

const NIM_BASE_URL = "https://integrate.api.nvidia.com/v1";
// VERY conservative: 20MB limit (NVIDIA's actual limit is 33MB but we stay far below)
const NIM_PAYLOAD_LIMIT = 20 * 1024 * 1024;
// Max base64 size per frame — must match Python script's MAX_BASE64_SIZE
const MAX_FRAME_BASE64 = 100 * 1024; // 100KB

const FRAME_ANALYSIS_PROMPT = `You are an expert pavement engineer. Analyze this image and detect damage on the road surface. For each damage found, respond ONLY with a valid JSON with this exact structure (no additional text, no markdown, no \`\`\`json):

{
  "damages_detected": [
    {
      "type": "linear_crack|alligator_crack|pothole|wear|subsidence|no_damage",
      "severity": "MINOR|MODERATE|SEVERE|CRITICAL",
      "confidence": 0.85,
      "affected_area_pct": 15,
      "description": "brief description in English"
    }
  ],
  "general_condition": "GOOD|FAIR|POOR|VERY_POOR",
  "requires_immediate_attention": false
}

If no visible damage, return damages_detected: [] and general_condition: "GOOD".`;

const REPORT_SYSTEM_PROMPT = `You are a civil engineer expert in pavement. You will receive a summary of a video inspection and must generate a technical executive report in English with these exact sections:

## EXECUTIVE SUMMARY
## KEY FINDINGS
## DAMAGE DISTRIBUTION (markdown table)
## PRIORITY RECOMMENDATIONS
## REPAIR COST ESTIMATES
## CONCLUSION

IMPORTANT: All measurements must be in Imperial units (feet/ft, square feet/sq ft). Never use meters or square meters.
- Use linear feet (ft) for crack lengths and dimensions
- Use square feet (sq ft) for areas
- Use USD per sq ft (USD/sq ft) for cost rates
- Use technical but accessible language. Include specific quantities (estimated linear feet, % of affected area, area in sq ft). For costs use ranges in USD/sq ft typical of the US pavement industry.`;

function getApiKey(): string {
  return process.env.NVIDIA_API_KEY || "";
}

function getVlmModel(): string {
  return process.env.VLM_MODEL || "meta/llama-3.2-11b-vision-instruct";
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
  damages_detected: Array<{
    type: string;
    severity: string;
    confidence: number;
    affected_area_pct: number;
    description: string;
  }>;
  general_condition: string;
  requires_immediate_attention: boolean;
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

/**
 * Normalize old Spanish field names to English (backward compatibility)
 */
function normalizeAnalysisResult(parsed: Record<string, unknown>): {
  damages_detected: NIMAnalysisResult["damages_detected"];
  general_condition: string;
  requires_immediate_attention: boolean;
} {
  // Handle damages_detected (new) or daños_detectados (old)
  let damages = parsed.damages_detected || parsed.daños_detectados || [];
  if (Array.isArray(damages)) {
    damages = damages.map((d: Record<string, unknown>) => ({
      type: d.type || d.tipo || "no_damage",
      severity: d.severity || d.severidad || "MINOR",
      confidence: Number(d.confidence || d.confianza || 0),
      affected_area_pct: Number(d.affected_area_pct || d.area_afectada_pct || 0),
      description: String(d.description || d.descripcion || ""),
    }));
  }

  const generalCondition = String(
    parsed.general_condition || parsed.condicion_general || "UNKNOWN"
  );
  const requiresAttention = Boolean(
    parsed.requires_immediate_attention || parsed.requiere_atencion_inmediata || false
  );

  // Normalize old Spanish condition values to English
  const conditionMap: Record<string, string> = {
    BUENA: "GOOD",
    REGULAR: "FAIR",
    MALA: "POOR",
    MUY_MALA: "VERY_POOR",
    DESCONOCIDA: "UNKNOWN",
  };

  // Normalize old Spanish severity values to English
  const severityMap: Record<string, string> = {
    LEVE: "MINOR",
    MODERADO: "MODERATE",
    SEVERO: "SEVERE",
    "CRÍTICO": "CRITICAL",
    CRITICO: "CRITICAL",
  };

  // Normalize old Spanish damage type values to English
  const typeMap: Record<string, string> = {
    grieta_lineal: "linear_crack",
    grieta_cocodrilo: "alligator_crack",
    bache: "pothole",
    desgaste: "wear",
    hundimiento: "subsidence",
    sin_daño: "no_damage",
    "sin_dano": "no_damage",
  };

  const normalizedCondition = conditionMap[generalCondition] || generalCondition;

  damages = damages.map((d: { type: string; severity: string }) => ({
    ...d,
    type: typeMap[d.type] || d.type,
    severity: severityMap[d.severity] || d.severity,
  }));

  return {
    damages_detected: damages,
    general_condition: normalizedCondition,
    requires_immediate_attention: requiresAttention,
  };
}

/**
 * Estimate the size of a base64-encoded image when wrapped in a JSON payload
 */
function estimatePayloadSize(frameB64: string): number {
  const dataUri = `data:image/jpeg;base64,${frameB64}`;
  const textPromptLen = Buffer.byteLength(FRAME_ANALYSIS_PROMPT, 'utf-8');
  const modelLen = Buffer.byteLength(getVlmModel(), 'utf-8');
  const jsonOverhead = 500;
  return dataUri.length + textPromptLen + modelLen + jsonOverhead;
}

/**
 * Check if a base64 frame is within safe size limits.
 * Returns the base64 if safe, or empty string if it should be skipped.
 */
function ensureFrameSizeLimit(frameB64: string): string {
  const currentSize = Buffer.byteLength(frameB64, 'utf-8');
  
  if (currentSize <= MAX_FRAME_BASE64) {
    return frameB64;
  }
  
  console.error(`[NIM] Frame base64 TOO LARGE: ${(currentSize / 1024).toFixed(1)}KB exceeds ${(MAX_FRAME_BASE64 / 1024).toFixed(0)}KB limit. Frame will be SKIPPED.`);
  // Return empty string to signal this frame should be skipped
  return "";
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
      damages_detected: [],
      general_condition: "UNKNOWN",
      requires_immediate_attention: false,
      nim_model_used: "none",
      processing_time_ms: 0,
      error: true,
      error_message: "NVIDIA_API_KEY not configured",
    };
  }

  // Check frame size — skip if too large
  const safeB64 = ensureFrameSizeLimit(frameB64);
  if (!safeB64) {
    console.error(`[NIM] SKIPPING frame ${frameIdx} — base64 too large (${(Buffer.byteLength(frameB64, 'utf-8') / 1024).toFixed(1)}KB)`);
    return {
      frame_idx: frameIdx,
      timestamp_sec: timestampSec,
      damages_detected: [],
      general_condition: "UNKNOWN",
      requires_immediate_attention: false,
      nim_model_used: "skipped",
      processing_time_ms: 0,
      error: true,
      error_message: `Frame skipped: base64 size ${(Buffer.byteLength(frameB64, 'utf-8') / 1024).toFixed(1)}KB exceeds ${(MAX_FRAME_BASE64 / 1024).toFixed(0)}KB limit`,
    };
  }
  
  // Log payload size for debugging
  const payloadSize = estimatePayloadSize(safeB64);
  const frameB64SizeKB = (Buffer.byteLength(safeB64, 'utf-8') / 1024).toFixed(1);
  console.log(`[NIM] Analyzing frame ${frameIdx} | base64 size: ${frameB64SizeKB}KB | estimated payload: ${(payloadSize / 1024 / 1024).toFixed(2)}MB | model: ${modelUsed}`);
  
  if (payloadSize > NIM_PAYLOAD_LIMIT) {
    console.error(`[NIM] FATAL: Payload too large (${(payloadSize / 1024 / 1024).toFixed(2)}MB) for frame ${frameIdx}. Skipping.`);
    return {
      frame_idx: frameIdx,
      timestamp_sec: timestampSec,
      damages_detected: [],
      general_condition: "UNKNOWN",
      requires_immediate_attention: false,
      nim_model_used: modelUsed,
      processing_time_ms: Date.now() - startTime,
      error: true,
      error_message: `Frame payload too large: ${(payloadSize / 1024 / 1024).toFixed(2)}MB exceeds ${(NIM_PAYLOAD_LIMIT / 1024 / 1024).toFixed(0)}MB limit. Frame base64 was ${frameB64SizeKB}KB.`,
    };
  }

  const buildPayload = (model: string) => ({
    model,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: FRAME_ANALYSIS_PROMPT },
          {
            type: "image_url",
            image_url: { url: `data:image/jpeg;base64,${safeB64}` },
          },
        ],
      },
    ],
    max_tokens: 512,
    temperature: 0.1,
  });

  let payload = buildPayload(modelUsed);

  // Models to try in order
  const modelsToTry = [modelUsed];
  if (modelUsed !== getFallbackVlm()) {
    modelsToTry.push(getFallbackVlm());
  }

  // Retry with exponential backoff
  let lastError: Error | null = null;
  let modelIndex = 0;

  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      // Switch to fallback model after 2 failed attempts with primary
      if (attempt === 2 && modelIndex < modelsToTry.length - 1) {
        modelIndex++;
        modelUsed = modelsToTry[modelIndex];
        payload = buildPayload(modelUsed);
        console.log(`[NIM] Switching to fallback model: ${modelUsed} for frame ${frameIdx}`);
      }

      const bodyStr = JSON.stringify(payload);
      const actualPayloadSize = Buffer.byteLength(bodyStr, 'utf-8');
      
      console.log(`[NIM] Attempt ${attempt + 1} | Model: ${modelUsed} | Payload: ${(actualPayloadSize / 1024 / 1024).toFixed(2)}MB`);
      
      // Final safety check before sending
      if (actualPayloadSize > NIM_PAYLOAD_LIMIT) {
        throw new Error(`EntityTooLarge: Payload ${(actualPayloadSize / 1024 / 1024).toFixed(2)}MB exceeds ${(NIM_PAYLOAD_LIMIT / 1024 / 1024).toFixed(0)}MB limit`);
      }

      const res = await fetch(`${NIM_BASE_URL}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: bodyStr,
      });

      if (res.status === 429) {
        // Rate limited
        const waitTime = Math.pow(2, attempt) * 1500;
        console.log(`[NIM] Rate limited (429) on frame ${frameIdx}, waiting ${waitTime}ms`);
        await new Promise((resolve) => setTimeout(resolve, waitTime));
        continue;
      }

      if (!res.ok) {
        const errorText = await res.text();
        console.error(`[NIM] API error ${res.status} on frame ${frameIdx}: ${errorText.slice(0, 500)}`);
        
        // If EntityTooLarge, try with smaller image or different model
        if (errorText.includes("EntityTooLarge")) {
          if (modelIndex < modelsToTry.length - 1) {
            modelIndex++;
            modelUsed = modelsToTry[modelIndex];
            payload = buildPayload(modelUsed);
            console.log(`[NIM] EntityTooLarge - switching to model: ${modelUsed}`);
            continue;
          }
          throw new Error(`EntityTooLarge: NVIDIA API rejected payload. Size: ${(actualPayloadSize / 1024 / 1024).toFixed(2)}MB. Try reducing video quality or duration.`);
        }
        
        throw new Error(`NIM API error: ${res.status} - ${errorText.slice(0, 200)}`);
      }

      const data = await res.json();
      const content = data.choices?.[0]?.message?.content || "";
      const parsed = parseJsonResponse(content);
      const normalized = normalizeAnalysisResult(parsed);
      const processingTimeMs = Date.now() - startTime;

      console.log(`[NIM] Frame ${frameIdx} analyzed successfully in ${processingTimeMs}ms with ${modelUsed}`);

      return {
        frame_idx: frameIdx,
        timestamp_sec: timestampSec,
        damages_detected: normalized.damages_detected,
        general_condition: normalized.general_condition,
        requires_immediate_attention: normalized.requires_immediate_attention,
        nim_model_used: modelUsed,
        processing_time_ms: processingTimeMs,
        error: false,
      };
    } catch (e) {
      lastError = e instanceof Error ? e : new Error(String(e));
      console.error(`[NIM] Attempt ${attempt + 1} failed for frame ${frameIdx}: ${lastError.message}`);
      
      // Don't retry on EntityTooLarge if we've tried all models
      if (lastError.message.includes("EntityTooLarge") && modelIndex >= modelsToTry.length - 1) {
        break;
      }
      
      const waitTime = Math.pow(2, attempt) * 1000;
      await new Promise((resolve) => setTimeout(resolve, waitTime));
    }
  }

  const processingTimeMs = Date.now() - startTime;
  return {
    frame_idx: frameIdx,
    timestamp_sec: timestampSec,
    damages_detected: [],
    general_condition: "UNKNOWN",
    requires_immediate_attention: false,
    nim_model_used: modelUsed,
    processing_time_ms: processingTimeMs,
    error: true,
    error_message: lastError?.message || "Max retries exceeded",
  };
}

/**
 * Force-convert any metric units left by the LLM into Imperial units.
 * The LLM sometimes ignores the "use Imperial only" instruction, so we
 * post-process the markdown to guarantee consistent output.
 */
function enforceImperialUnits(markdown: string): string {
  let result = markdown;

  // Replace m² / sq m / square meters → sq ft  (1 m² ≈ 10.764 sq ft)
  result = result.replace(/(\d[\d,]*\.?\d*)\s*m²/g, (_, num) => {
    const val = parseFloat(num.replace(/,/g, "")) * 10.764;
    return `${val.toFixed(1)} sq ft`;
  });
  result = result.replace(/(\d[\d,]*\.?\d*)\s*sq\s*m(?:eters?)?/gi, (_, num) => {
    const val = parseFloat(num.replace(/,/g, "")) * 10.764;
    return `${val.toFixed(1)} sq ft`;
  });
  result = result.replace(/square\s+meters?/gi, "sq ft");

  // Replace USD/m² → USD/sq ft
  result = result.replace(/USD\s*\/\s*m²/g, "USD/sq ft");
  result = result.replace(/\$\/m²/g, "$/sq ft");
  result = result.replace(/per\s+m²/gi, "per sq ft");
  result = result.replace(/per\s+square\s+meter/gi, "per sq ft");

  // Replace meters / m (standalone, not part of another word) → ft  (1 m ≈ 3.281 ft)
  result = result.replace(/(\d[\d,]*\.?\d*)\s*(?:linear\s+)?meters?/gi, (_, num) => {
    const val = parseFloat(num.replace(/,/g, "")) * 3.28084;
    return `${val.toFixed(1)} ft`;
  });
  // "m" as unit after a number but NOT "mm", "cm", "max", "min", "ms", "mb"
  result = result.replace(/(\d[\d,]*\.?\d*)\s+m\b(?!(m|b|s|x))/g, (_, num) => {
    const val = parseFloat(num.replace(/,/g, "")) * 3.28084;
    return `${val.toFixed(1)} ft`;
  });

  // Replace km → miles (1 km ≈ 0.621 miles)
  result = result.replace(/(\d[\d,]*\.?\d*)\s*km/gi, (_, num) => {
    const val = parseFloat(num.replace(/,/g, "")) * 0.621371;
    return `${val.toFixed(2)} miles`;
  });

  // Replace cm → inches (1 cm ≈ 0.394 in)
  result = result.replace(/(\d[\d,]*\.?\d*)\s*cm\b/gi, (_, num) => {
    const val = parseFloat(num.replace(/,/g, "")) * 0.393701;
    return `${val.toFixed(1)} in`;
  });

  // Replace mm → inches (1 mm ≈ 0.0394 in)
  result = result.replace(/(\d[\d,]*\.?\d*)\s*mm\b/gi, (_, num) => {
    const val = parseFloat(num.replace(/,/g, "")) * 0.0393701;
    return `${val.toFixed(2)} in`;
  });

  return result;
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
        content: `Here is the pavement inspection summary:\n\n${summaryText}`,
      },
    ],
    max_tokens: 2000,
    temperature: 0.3,
  };

  console.log(`[NIM] Generating report with ${llmModel}, summary size: ${(summaryText.length / 1024).toFixed(1)}KB`);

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
        const errorText = await res.text();
        throw new Error(`NIM API error: ${res.status} - ${errorText.slice(0, 200)}`);
      }

      const data = await res.json();
      const rawContent = data.choices?.[0]?.message?.content || "Error: No content in response";
      const content = enforceImperialUnits(rawContent);
      console.log(`[NIM] Report generated successfully, length: ${content.length} chars (imperial units enforced)`);
      return content;
    } catch (e) {
      if (attempt === 2) {
        const errMsg = e instanceof Error ? e.message : String(e);
        return `## Error Generating Report\n\n${errMsg}\n\n### Data Summary\n\n\`\`\`json\n${summaryText}\n\`\`\``;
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
