/** Streaming chat with the engine's OpenAI-compatible API (coli serve on http://127.0.0.1:8000/v1). */
export interface ChatMessage { role: "system" | "user" | "assistant"; content: string }

export async function listModels(base: string, timeoutMs = 4000): Promise<string[]> {
  const res = await fetch(base.replace(/\/+$/, "") + "/models", { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error("HTTP " + res.status);
  const body = (await res.json()) as { data?: { id?: string }[] };
  return (body.data ?? []).map((m) => m.id ?? "").filter(Boolean);
}

export async function streamChat(options: { base: string; model: string; messages: ChatMessage[]; temperature: number; maxTokens: number; signal: AbortSignal; onToken: (text: string) => void }) {
  const res = await fetch(options.base.replace(/\/+$/, "") + "/chat/completions", {
    method: "POST",
    signal: options.signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: options.model, messages: options.messages, stream: true, temperature: options.temperature, max_tokens: options.maxTokens }),
  });
  if (!res.ok || !res.body) throw new Error("HTTP " + res.status);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const s = line.trim();
      if (!s.startsWith("data:")) continue;
      const payload = s.slice(5).trim();
      if (payload === "[DONE]") return;
      try {
        const delta = (JSON.parse(payload) as { choices?: { delta?: { content?: string } }[] }).choices?.[0]?.delta?.content;
        if (delta) options.onToken(delta);
      } catch {
        /* a partial line: the next chunk completes it */
      }
    }
  }
}
