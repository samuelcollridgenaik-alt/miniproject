import { GoogleGenAI } from "@google/genai";
import { CONFIG } from "../config.js";
import type { LLMProviderId, LLMUsage } from "../types.js";
import { checkedOutputLimit } from "./usageLimits.js";
import { executionLogger } from "./executionLogger.js";

export async function streamTutor(
  provider: Exclude<LLMProviderId, "cognify-curriculum">,
  prompt: string,
  instruction: string,
  onDelta: (token: string) => void,
  signal: AbortSignal,
) {
  const limit = checkedOutputLimit(prompt, instruction);
  const model =
    provider === "groq"
      ? CONFIG.groq.model
      : provider === "gemini-lite"
        ? CONFIG.geminiLite.model
        : CONFIG.gemini.model;
  const began = Date.now();
  let answer = "";
  let usage: LLMUsage | undefined;
  const append = (token?: string) => {
    if (token) {
      answer += token;
      onDelta(token);
    }
  };
  try {
    if (provider === "groq") {
      if (!CONFIG.groq.apiKey) throw Error("Provider unavailable.");
      const response = await fetch(CONFIG.groq.apiUrl, {
        method: "POST",
        signal,
        headers: {
          Authorization: "Bearer " + CONFIG.groq.apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: instruction },
            { role: "user", content: prompt },
          ],
          max_tokens: limit,
          stream: true,
          stream_options: { include_usage: true },
        }),
      });
      if (!response.ok || !response.body) throw Error("Provider unavailable.");
      const reader = response.body
        .pipeThrough(new TextDecoderStream())
        .getReader();
      let pending = "",
        ended = false;
      while (!ended) {
        const { value, done } = await reader.read();
        pending += value ?? "";
        const lines = pending.split("\n");
        pending = lines.pop() ?? "";
        if (done && pending) {
          lines.push(pending);
          pending = "";
        }
        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") {
            ended = true;
            break;
          }
          const piece = JSON.parse(data);
          if (piece.error) throw Error("Provider stream failed.");
          append(piece.choices?.[0]?.delta?.content);
          const totals = piece.usage ?? piece.x_groq?.usage;
          if (totals)
            usage = {
              promptTokens: totals.prompt_tokens,
              completionTokens: totals.completion_tokens,
              totalTokens: totals.total_tokens,
            };
        }
        if (done && !ended) throw Error("Incomplete provider stream.");
      }
    } else {
      if (!CONFIG.gemini.apiKey) throw Error("Provider unavailable.");
      const client = new GoogleGenAI({ apiKey: CONFIG.gemini.apiKey });
      const stream = await client.models.generateContentStream({
        model,
        contents: prompt,
        config: {
          systemInstruction: instruction,
          maxOutputTokens: limit,
          temperature: 0.2,
          abortSignal: signal,
        },
      });
      for await (const piece of stream) {
        append(piece.text);
        const totals = piece.usageMetadata;
        if (totals)
          usage = {
            promptTokens: totals.promptTokenCount,
            completionTokens: totals.candidatesTokenCount,
            totalTokens: totals.totalTokenCount,
          };
      }
    }
    if (!answer.trim()) throw Error("Empty provider response.");
    executionLogger.log({
      taskType: "tutor",
      provider,
      model,
      success: true,
      latencyMs: Date.now() - began,
      usage,
    });
    return { answer, model, usage };
  } catch {
    executionLogger.log({
      taskType: "tutor",
      provider,
      model,
      success: false,
      latencyMs: Date.now() - began,
      usage,
    });
    throw Error(
      "The selected model could not complete the answer. Retry or choose another model.",
    );
  }
}
