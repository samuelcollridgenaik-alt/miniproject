import { sessionFetch } from "./sessionFetch.js";
export async function apiJson<T>(
  url: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await sessionFetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(90000),
  });
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new Error(
      `The service returned an unreadable response (${response.status}). Please retry.`,
    );
  }
  if (!data || typeof data !== "object")
    throw new Error(
      "The service returned an unexpected response. Please retry.",
    );
  const payload = data as { success?: boolean; error?: string };
  if (!response.ok || payload.success === false)
    throw new Error(
      typeof payload.error === "string"
        ? payload.error
        : `The request failed (${response.status}). Please retry.`,
    );
  return data as T;
}
