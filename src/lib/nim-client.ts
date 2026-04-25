import sharp from "sharp";

const NIM_BASE_URL = "https://integrate.api.nvidia.com/v1";
// NVIDIA's actual limit is 33,554,432 bytes (32MB).
// We set our safety limit to 10MB — way below the actual limit.
const NIM_PAYLOAD_HARD_LIMIT = 10 * 1024 * 1024;
// Max base64 size per frame after sharp re-encoding
const MAX_FRAME_BASE64 = 30 * 1024; // 30KB — very conservative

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

  const conditionMap: Record<string, string> = {
    BUENA: "GOOD",
    REGULAR: "FAIR",
    MALA: "POOR",
    MUY_MALA: "VERY_POOR",
    DESCONOCIDA: "UNKNOWN",
  };

  const severityMap: Record<string, string> = {
    LEVE: "MINOR",
    MODERADO: "MODERATE",
    SEVERO: "SEVERE",
    "CRÍTICO": "CRITICAL",
    CRITICO: "CRITICAL",
  };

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
 * Re-encode a base64 image using sharp to guarantee small size.
 * This is the CRITICAL safety net that prevents EntityTooLarge errors.
 */
async function reEncodeFrame(frameB64: string, maxSizeBytes: number = MAX_FRAME_BASE64): Promise<string> {
  try {
    const rawBuffer = Buffer.from(frameB64, "base64");

    console.log(`[NIM-RECODE] Input base64: ${(frameB64.length / 1024).toFixed(1)}KB, raw image: ${(rawBuffer.length / 1024).toFixed(1)}KB`);

    // Try progressively smaller sizes
    const sizeSteps = [
      { width: 224, quality: 25 },
      { width: 192, quality: 20 },
      { width: 160, quality: 15 },
      { width: 128, quality: 10 },
      { width: 96, quality: 8 },
    ];

    for (const step of sizeSteps) {
      const reencoded = await sharp(rawBuffer)
        .resize(step.width, step.width, { fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: step.quality })
        .toBuffer();

      const newB64 = reencoded.toString("base64");
      console.log(`[NIM-RECODE] ${step.width}px q${step.quality}: ${(newB64.length / 1024).toFixed(1)}KB`);

      if (newB64.length <= maxSizeBytes) {
        console.log(`[NIM-RECODE] ✓ Acceptable at ${step.width}px q${step.quality}: ${(newB64.length / 1024).toFixed(1)}KB`);
        return newB64;
      }
    }

    // Last resort: smallest possible
    const smallest = await sharp(rawBuffer)
      .resize(64, 64, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 5 })
      .toBuffer();

    const smallestB64 = smallest.toString("base64");
    console.log(`[NIM-RECODE] Last resort 64px q5: ${(smallestB64.length / 1024).toFixed(1)}KB`);
    return smallestB64;
  } catch (e) {
    console.error(`[NIM-RECODE] Sharp re-encoding failed:`, e);
    // If sharp fails, truncate to a safe size
    if (frameB64.length > maxSizeBytes) {
      console.error(`[NIM-RECODE] WARNING: Sharp failed and frame too large — CANNOT send safely, returning minimal`);
      // Return a 1x1 white pixel JPEG as fallback
      return "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAFBABAAAAAAAAAAAAAAAAAAAACf/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKgA/9k=";
    }
    return frameB64;
  }
}

/**
 * Build the API payload and measure its actual size
 */
function buildPayload(model: string, frameB64: string) {
  return {
    model,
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
}

/**
 * Calculate the exact byte size of a payload when serialized as JSON
 */
function measurePayloadSize(payload: unknown): number {
  return Buffer.byteLength(JSON.stringify(payload), "utf-8");
}

export async function analyzeFrame(
  frameB64: string,
  frameIdx: number,
  timestampSec: number
): Promise<NIMAnalysisResult> {
  const startTime = Date.now();
  const apiKey = getApiKey();
  const modelUsed = getVlmModel();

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

  // STEP 1: Always re-encode with sharp to guarantee small size
  console.log(`[NIM] Frame ${frameIdx} | original base64: ${(frameB64.length / 1024).toFixed(1)}KB`);

  const safeB64 = await reEncodeFrame(frameB64, MAX_FRAME_BASE64);
  console.log(`[NIM] Frame ${frameIdx} | re-encoded base64: ${(safeB64.length / 1024).toFixed(1)}KB`);

  // STEP 2: Build payload and measure EXACT byte size
  const payload = buildPayload(modelUsed, safeB64);
  const actualPayloadSize = measurePayloadSize(payload);

  console.log(`[NIM] Frame ${frameIdx} | final payload: ${(actualPayloadSize / 1024).toFixed(1)}KB | model: ${modelUsed}`);

  // STEP 3: HARD PRE-FLIGHT CHECK — refuse to send if payload is too large
  if (actualPayloadSize > NIM_PAYLOAD_HARD_LIMIT) {
    console.error(`[NIM] Frame ${frameIdx} SKIPPED — payload ${(actualPayloadSize / 1024 / 1024).toFixed(2)}MB exceeds hard limit ${NIM_PAYLOAD_HARD_LIMIT / 1024 / 1024}MB`);

    // Try ultra-aggressive re-encoding
    const ultraSmall = await reEncodeFrame(frameB64, 10 * 1024); // 10KB target
    const ultraPayload = buildPayload(modelUsed, ultraSmall);
    const ultraSize = measurePayloadSize(ultraPayload);

    console.log(`[NIM] Frame ${frameIdx} | ultra-compressed payload: ${(ultraSize / 1024).toFixed(1)}KB`);

    if (ultraSize > NIM_PAYLOAD_HARD_LIMIT) {
      console.error(`[NIM] Frame ${frameIdx} SKIPPED — even ultra-compressed payload too large (${(ultraSize / 1024 / 1024).toFixed(2)}MB)`);
      return {
        frame_idx: frameIdx,
        timestamp_sec: timestampSec,
        damages_detected: [],
        general_condition: "UNKNOWN",
        requires_immediate_attention: false,
        nim_model_used: modelUsed,
        processing_time_ms: Date.now() - startTime,
        error: true,
        error_message: `Frame skipped: payload too large even after aggressive compression (${(ultraSize / 1024 / 1024).toFixed(2)}MB)`,
      };
    }

    // Use the ultra-compressed version
    return sendToNimAPI(ultraPayload, ultraSize, modelUsed, frameIdx, timestampSec, startTime, frameB64);
  }

  return sendToNimAPI(payload, actualPayloadSize, modelUsed, frameIdx, timestampSec, startTime, frameB64);
}

/**
 * Actually send the request to NVIDIA NIM API with retries
 */
async function sendToNimAPI(
  payload: ReturnType<typeof buildPayload>,
  payloadSize: number,
  modelUsed: string,
  frameIdx: number,
  timestampSec: number,
  startTime: number,
  originalB64: string,
): Promise<NIMAnalysisResult> {
  const apiKey = getApiKey();
  let currentPayload = payload;
  let currentSize = payloadSize;
  let currentModel = modelUsed;
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      // Re-serialize each time (payload may have been re-encoded)
      const bodyStr = JSON.stringify(currentPayload);
      currentSize = Buffer.byteLength(bodyStr, "utf-8");

      // PRE-FLIGHT: Double-check size before sending
      if (currentSize > NIM_PAYLOAD_HARD_LIMIT) {
        console.error(`[NIM] PRE-FLIGHT CHECK FAILED — payload ${currentSize}B > ${NIM_PAYLOAD_HARD_LIMIT}B — re-encoding urgently`);
        const emergencyB64 = await reEncodeFrame(originalB64, 5 * 1024); // 5KB target
        currentPayload = buildPayload(currentModel, emergencyB64);
        const emergencyBody = JSON.stringify(currentPayload);
        const emergencySize = Buffer.byteLength(emergencyBody, "utf-8");

        if (emergencySize > NIM_PAYLOAD_HARD_LIMIT) {
          console.error(`[NIM] Emergency re-encode still too large: ${emergencySize}B — SKIPPING frame`);
          return {
            frame_idx: frameIdx,
            timestamp_sec: timestampSec,
            damages_detected: [],
            general_condition: "UNKNOWN",
            requires_immediate_attention: false,
            nim_model_used: currentModel,
            processing_time_ms: Date.now() - startTime,
            error: true,
            error_message: `Frame skipped: payload ${emergencySize}B exceeds limit`,
          };
        }

        // Use emergency version
        return sendToNimAPI(currentPayload, emergencySize, currentModel, frameIdx, timestampSec, startTime, originalB64);
      }

      console.log(`[NIM] Attempt ${attempt + 1} | Model: ${currentModel} | Payload: ${(currentSize / 1024).toFixed(1)}KB`);

      const res = await fetch(`${NIM_BASE_URL}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: bodyStr,
      });

      if (res.status === 429) {
        const waitTime = Math.pow(2, attempt) * 2000;
        console.log(`[NIM] Rate limited (429) on frame ${frameIdx}, waiting ${waitTime}ms`);
        await new Promise((resolve) => setTimeout(resolve, waitTime));
        continue;
      }

      if (!res.ok) {
        const errorText = await res.text();
        console.error(`[NIM] API error ${res.status} on frame ${frameIdx}: ${errorText.slice(0, 500)}`);

        // If EntityTooLarge, re-encode even smaller and retry
        if (errorText.includes("EntityTooLarge")) {
          console.warn(`[NIM] EntityTooLarge on attempt ${attempt + 1} — re-encoding frame ${frameIdx} to even smaller size`);

          const smallerB64 = await reEncodeFrame(originalB64, 8 * 1024); // 8KB target
          currentPayload = buildPayload(currentModel, smallerB64);
          const smallerBody = JSON.stringify(currentPayload);
          const smallerSize = Buffer.byteLength(smallerBody, "utf-8");

          console.log(`[NIM] Re-encoded to ${(smallerSize / 1024).toFixed(1)}KB, retrying...`);

          if (smallerSize > NIM_PAYLOAD_HARD_LIMIT) {
            console.error(`[NIM] Re-encoded payload still too large: ${smallerSize}B — SKIPPING frame`);
            return {
              frame_idx: frameIdx,
              timestamp_sec: timestampSec,
              damages_detected: [],
              general_condition: "UNKNOWN",
              requires_immediate_attention: false,
              nim_model_used: currentModel,
              processing_time_ms: Date.now() - startTime,
              error: true,
              error_message: `Frame skipped: EntityTooLarge even after re-encoding to ${smallerSize}B`,
            };
          }
          continue;
        }

        throw new Error(`NIM API error: ${res.status} - ${errorText.slice(0, 200)}`);
      }

      const data = await res.json();
      const content = data.choices?.[0]?.message?.content || "";
      const parsed = parseJsonResponse(content);
      const normalized = normalizeAnalysisResult(parsed);
      const processingTimeMs = Date.now() - startTime;

      console.log(`[NIM] Frame ${frameIdx} analyzed successfully in ${processingTimeMs}ms with ${currentModel}`);

      return {
        frame_idx: frameIdx,
        timestamp_sec: timestampSec,
        damages_detected: normalized.damages_detected,
        general_condition: normalized.general_condition,
        requires_immediate_attention: normalized.requires_immediate_attention,
        nim_model_used: currentModel,
        processing_time_ms: processingTimeMs,
        error: false,
      };
    } catch (e) {
      lastError = e instanceof Error ? e : new Error(String(e));
      console.error(`[NIM] Attempt ${attempt + 1} failed for frame ${frameIdx}: ${lastError.message}`);

      if (lastError.message.includes("EntityTooLarge") && attempt >= 1) {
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
    nim_model_used: currentModel,
    processing_time_ms: processingTimeMs,
    error: true,
    error_message: lastError?.message || "Max retries exceeded",
  };
}

/**
 * Force-convert any metric units left by the LLM into Imperial units.
 */
function enforceImperialUnits(markdown: string): string {
  let result = markdown;

  result = result.replace(/(\d[\d,]*\.?\d*)\s*m²/g, (_, num) => {
    const val = parseFloat(num.replace(/,/g, "")) * 10.764;
    return `${val.toFixed(1)} sq ft`;
  });
  result = result.replace(/(\d[\d,]*\.?\d*)\s*sq\s*m(?:eters?)?/gi, (_, num) => {
    const val = parseFloat(num.replace(/,/g, "")) * 10.764;
    return `${val.toFixed(1)} sq ft`;
  });
  result = result.replace(/square\s+meters?/gi, "sq ft");

  result = result.replace(/USD\s*\/\s*m²/g, "USD/sq ft");
  result = result.replace(/\$\/m²/g, "$/sq ft");
  result = result.replace(/per\s+m²/gi, "per sq ft");
  result = result.replace(/per\s+square\s+meter/gi, "per sq ft");

  result = result.replace(/(\d[\d,]*\.?\d*)\s*(?:linear\s+)?meters?/gi, (_, num) => {
    const val = parseFloat(num.replace(/,/g, "")) * 3.28084;
    return `${val.toFixed(1)} ft`;
  });
  result = result.replace(/(\d[\d,]*\.?\d*)\s+m\b(?!(m|b|s|x))/g, (_, num) => {
    const val = parseFloat(num.replace(/,/g, "")) * 3.28084;
    return `${val.toFixed(1)} ft`;
  });

  result = result.replace(/(\d[\d,]*\.?\d*)\s*km/gi, (_, num) => {
    const val = parseFloat(num.replace(/,/g, "")) * 0.621371;
    return `${val.toFixed(2)} miles`;
  });

  result = result.replace(/(\d[\d,]*\.?\d*)\s*cm\b/gi, (_, num) => {
    const val = parseFloat(num.replace(/,/g, "")) * 0.393701;
    return `${val.toFixed(1)} in`;
  });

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
    return `## Error\n\nNVIDIA_API_KEY not configured. Please set it in your .env file.\n\n### Data Summary\n\n\`\`\`json\n${JSON.stringify(sessionSummary, null, 2)}\`\`\``;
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

  // Pre-flight size check for report payload too
  const payloadSize = Buffer.byteLength(JSON.stringify(payload), "utf-8");
  console.log(`[NIM] Generating report with ${llmModel}, summary size: ${(summaryText.length / 1024).toFixed(1)}KB, total payload: ${(payloadSize / 1024).toFixed(1)}KB`);

  if (payloadSize > NIM_PAYLOAD_HARD_LIMIT) {
    console.error(`[NIM] Report payload too large: ${(payloadSize / 1024 / 1024).toFixed(2)}MB — truncating summary`);
    // Truncate the summary to fit
    const truncatedSummary = summaryText.slice(0, 5000);
    payload.messages[1] = {
      role: "user",
      content: `Here is the pavement inspection summary (truncated):\n\n${truncatedSummary}`,
    };
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const bodyStr = JSON.stringify(payload);
      const res = await fetch(`${NIM_BASE_URL}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: bodyStr,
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
        return `## Error Generating Report\n\n${errMsg}\n\n### Data Summary\n\n\`\`\`json\n${summaryText}\`\`\``;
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
