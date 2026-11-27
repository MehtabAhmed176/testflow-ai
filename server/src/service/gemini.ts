import { ApiError, FinishReason, GoogleGenAI } from "@google/genai";
import { z } from "zod";

export class ExtractionError extends Error {
  constructor(
    message: string,
    public readonly status = 502,
    public readonly errors?: z.ZodIssue[],
  ) {
    super(message);
    this.name = "ExtractionError";
  }
}

export type ModelMessage = {
  role: "user" | "assistant";
  content: string;
};

export function useGemini() {
  const provider = process.env.AI_PROVIDER?.trim() || "claude";
  if (provider !== "claude" && provider !== "gemini") {
    throw new ExtractionError("Set AI_PROVIDER to claude or gemini.", 503);
  }
  return provider === "gemini";
}

export async function generateGeminiJson(
  systemInstruction: string,
  messages: ModelMessage[],
  schema: z.ZodType,
): Promise<unknown> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const model = process.env.GEMINI_MODEL?.trim();
  if (!apiKey || !model) {
    throw new ExtractionError("Set GEMINI_API_KEY and GEMINI_MODEL on the server.", 503);
  }

  const client = new GoogleGenAI({ apiKey, vertexai: false });
  const { $schema, ...responseJsonSchema } = z.toJSONSchema(schema);
  try {
    const response = await client.models.generateContent({
      model,
      contents: messages.map(({ role, content }) => ({
        role: role === "assistant" ? "model" : "user",
        parts: [{ text: content }],
      })),
      config: {
        systemInstruction,
        maxOutputTokens: 4096,
        responseMimeType: "application/json",
        responseJsonSchema,
      },
    });

    const finishReason = response.candidates?.[0]?.finishReason;
    if (response.promptFeedback?.blockReason || finishReason === FinishReason.SAFETY) {
      throw new ExtractionError("Gemini blocked this request or response.");
    }
    if (finishReason === FinishReason.MAX_TOKENS) {
      throw new ExtractionError("Gemini's response was cut off.");
    }
    if (finishReason !== FinishReason.STOP) {
      throw new ExtractionError("Gemini could not complete the response.");
    }
    if (!response.text?.trim()) {
      throw new ExtractionError("Gemini returned an empty response.");
    }
    try {
      return JSON.parse(response.text) as unknown;
    } catch {
      throw new ExtractionError("Gemini returned invalid JSON.");
    }
  } catch (error) {
    if (error instanceof ExtractionError) throw error;
    if (error instanceof ApiError) {
      if (error.status === 429 || error.status === 503) {
        throw new ExtractionError("Gemini is rate-limited or unavailable. Please try again later.", 503);
      }
      if (error.status === 401 || error.status === 403) {
        throw new ExtractionError("The server could not authenticate with Gemini.", 503);
      }
    }
    throw new ExtractionError("The request to Gemini failed. Please try again later.");
  }
}
