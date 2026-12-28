import OpenAI from "openai";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export type ChatFn = (messages: ChatMessage[]) => Promise<string>;

export function checkBaseURL(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("La dirección de la API no es válida.");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) throw new Error("La dirección de la API debe empezar por https.");
  return value.replace(/\/+$/, "");
}

export function createChat(apiKey: string, baseURL: string, model: string, timeoutMs: number): ChatFn {
  const client = new OpenAI({ apiKey, baseURL: checkBaseURL(baseURL), timeout: timeoutMs, maxRetries: 0 });
  return async (messages) => {
    // El plazo cubre también una respuesta que empieza y no termina.
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), timeoutMs);
    try {
      const reply = await client.chat.completions.create({ model, messages }, { signal: stop.signal });
      return reply.choices?.[0]?.message?.content ?? "";
    } finally {
      clearTimeout(timer);
    }
  };
}

/** Traduce el fallo a algo que se entiende. Nunca incluye el error original. */
export function explainFailure(e: unknown): string {
  if (e instanceof OpenAI.APIUserAbortError || e instanceof OpenAI.APIConnectionTimeoutError) return "La API ha tardado demasiado en responder.";
  if (e instanceof OpenAI.APIConnectionError) return "No hay conexión con la API.";
  if (e instanceof OpenAI.APIError) {
    if (e.status === 401 || e.status === 403) return "La API no acepta la clave.";
    if (e.status === 404) return "La API no encuentra ese modelo o esa dirección.";
    if (e.status === 429) return "La API ha alcanzado su límite de uso.";
    return `La API ha fallado (código ${e.status ?? "desconocido"}).`;
  }
  return "La API ha devuelto algo que no se puede usar.";
}

/** Con estos fallos, insistir no sirve. */
export function isFinal(e: unknown): boolean {
  return e instanceof OpenAI.APIError && (e.status === 401 || e.status === 403 || e.status === 404);
}
