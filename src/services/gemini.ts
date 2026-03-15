import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "" });

export const geminiModel = ai.models.generateContent.bind(ai.models);

export async function askGemini(prompt: string, history: { role: string, parts: { text: string }[] }[], modelName: string = "gemini-3-flash-preview") {
  const response = await ai.models.generateContent({
    model: modelName,
    contents: [...history, { role: "user", parts: [{ text: prompt }] }],
  });
  return response.text;
}
