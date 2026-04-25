import { NextResponse } from "next/server";

const NIM_BASE_URL = "https://integrate.api.nvidia.com/v1";

export async function GET() {
  const apiKey = process.env.NVIDIA_API_KEY || "";
  let nimReachable = false;

  if (apiKey) {
    try {
      const res = await fetch(`${NIM_BASE_URL}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(10000),
      });
      nimReachable = res.ok;
    } catch {
      nimReachable = false;
    }
  }

  return NextResponse.json({
    status: nimReachable ? "healthy" : "degraded",
    nim_api_reachable: nimReachable,
    model_vlm: process.env.VLM_MODEL || "meta/llama-4-scout-17b-16e-instruct",
    model_llm: process.env.LLM_MODEL || "meta/llama-3.3-70b-instruct",
    api_key_configured: !!apiKey,
  });
}
