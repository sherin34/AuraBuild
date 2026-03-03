import { Content } from "@google/genai";

export async function generateWebsite(
  prompt: string, 
  images: { data: string; mimeType: string }[],
  history: Content[] = []
) {
  try {
    const response = await fetch("/api/generate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        prompt,
        images,
        history
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      if (data.error === "API_QUOTA_EXCEEDED" || response.status === 429) {
        throw new Error("API_QUOTA_EXCEEDED");
      }
      if (data.error === "API_KEY_INVALID") {
        throw new Error("API_KEY_INVALID");
      }
      if (data.error === "GEMINI_API_KEY_MISSING") {
        throw new Error("GEMINI_API_KEY_MISSING");
      }
      throw new Error(data.details || data.error || "Failed to generate website");
    }

    return {
      text: data.text || "",
      history: data.history || []
    };
  } catch (error: any) {
    console.error("Generation error:", error);
    throw error;
  }
}
