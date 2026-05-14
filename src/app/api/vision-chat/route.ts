import { NextRequest, NextResponse } from "next/server";
import ZAI from "z-ai-web-dev-sdk";

// Initialize ZAI instance (singleton pattern for performance)
let zaiInstance: typeof ZAI | null = null;

async function getZAI() {
  if (!zaiInstance) {
    zaiInstance = await ZAI.create();
  }
  return zaiInstance;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { messages, model = "glm-4.6v", thinking = false } = body;

    if (!messages || !Array.isArray(messages)) {
      return NextResponse.json(
        { error: "Messages array is required" },
        { status: 400 }
      );
    }

    const zai = await getZAI();

    const response = await zai.chat.completions.createVision({
      model,
      messages,
      thinking: { type: thinking ? "enabled" : "disabled" },
    });

    const reply = response.choices?.[0]?.message?.content;

    return NextResponse.json({
      success: true,
      content: reply ?? "",
      fullResponse: response,
    });
  } catch (error) {
    console.error("Vision chat error:", error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return NextResponse.json(
      { 
        success: false, 
        error: errorMessage 
      },
      { status: 500 }
    );
  }
}
