import { LLMProvider, LLMProviderId, LLMRequestOptions, LLMResponse } from '../types.js';
import { CONFIG } from '../config.js';
import { checkedOutputLimit } from './usageLimits.js';
import { executionLogger } from './executionLogger.js';

export class GroqLlamaAdapter implements LLMProvider {
  public id: LLMProviderId = 'groq';
  public name = 'Groq Llama';
  public family = 'Llama 3.3';
  public defaultModel = CONFIG.groq.model;

  public isConfigured(apiKeyOverride?: string): boolean {
    const key = apiKeyOverride || CONFIG.groq.apiKey;
    return !!key && key.trim() !== '' && !key.startsWith('MY_');
  }

  public async ping(apiKeyOverride?: string): Promise<{ ok: boolean; latencyMs: number; message?: string }> {
    const startTime = Date.now();
    if (!this.isConfigured(apiKeyOverride)) {
      return { ok: false, latencyMs: 0, message: 'Groq API key is not configured.' };
    }

    const key = apiKeyOverride || CONFIG.groq.apiKey;

    try {
      const url = new URL('/openai/v1/models/' + encodeURIComponent(this.defaultModel), CONFIG.groq.apiUrl);
      const response = await fetch(url, {headers:{Authorization:'Bearer '+key}, signal:AbortSignal.timeout(3500)});
      return {ok:response.ok,latencyMs:Date.now()-startTime,message:response.ok ? 'Model available' : 'Model unavailable'};
    } catch (err: any) {
      return { ok: false, latencyMs: Date.now() - startTime, message: err?.message || 'Groq ping failed' };
    }
  }

  public async generate(prompt: string, options?: LLMRequestOptions): Promise<LLMResponse> {
    const outputLimit = checkedOutputLimit(prompt, options?.systemInstruction, options?.maxTokens);
    const startTime = Date.now();
    const requestId = options?.requestId || executionLogger.generateRequestId('groq');
    const key = options?.apiKeyOverride || CONFIG.groq.apiKey;

    if (!this.isConfigured(key)) {
      const err = 'Groq API is unconfigured: Valid Groq API key is missing.';
      executionLogger.log({
        taskType: 'summary',
        provider: 'groq',
        model: this.defaultModel,
        latencyMs: 0,
        success: false,
      });
      throw new Error(err);
    }

    const messages: Array<{ role: string; content: string }> = [];
    if (options?.systemInstruction) {
      messages.push({ role: 'system', content: options.systemInstruction });
    }
    messages.push({ role: 'user', content: prompt });

    const payload: any = {
      model: this.defaultModel,
      messages,
      temperature: options?.temperature ?? 0.3,
      max_tokens: outputLimit,
    };


    if (options?.jsonMode) {
      payload.response_format = { type: 'json_object' };
    }

    const activeModel = this.defaultModel;

    try {
      const response = await fetch(CONFIG.groq.apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${key}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(options?.timeoutMs || CONFIG.groq.timeoutMs),
      });

      const latencyMs = Date.now() - startTime;

      if (!response.ok) {
        throw new Error('Groq request failed.');
      }

      const result = await response.json();
      const outputText = result.choices?.[0]?.message?.content || '';

      const usage = result.usage ? {
        promptTokens: result.usage.prompt_tokens,
        completionTokens: result.usage.completion_tokens,
        totalTokens: result.usage.total_tokens,
      } : undefined;

      executionLogger.log({
        taskType: 'summary',
        provider: 'groq',
        model: activeModel,
        latencyMs,
        success: true,
        usage,
      });

      return {
        requestId,
        provider: 'groq',
        model: activeModel,
        text: outputText,
        latencyMs,
        usage,
      };
    } catch (err: any) {
      const latencyMs = Date.now() - startTime;
      executionLogger.log({
        taskType: 'summary',
        provider: 'groq',
        model: activeModel,
        latencyMs,
        success: false,
      });
      throw new Error(`Groq generation failed: ${err?.message || err}`);
    }
  }
}

export const groqAdapter = new GroqLlamaAdapter();
