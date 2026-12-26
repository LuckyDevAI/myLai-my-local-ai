/** Streaming chat with the engine's OpenAI-compatible API (coli serve on http://127.0.0.1:8000/v1). */
import type { ToolSpec } from "./mcp-tools";

export interface ToolCall { id: string; type: "function"; function: { name: string; arguments: string } }
export type ChatMessage =
  | { role: "system" | "user" | "assistant"; content: string; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export async function listModels(base: string, timeoutMs = 4000): Promise<string[]> {
  const res = await fetch(base.replace(/\/+$/, "") + "/models", { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error("HTTP " + res.status);
  const body = (await res.json()) as { data?: { id?: string }[] };
  return (body.data ?? []).map((m) => m.id ?? "").filter(Boolean);
}

export async function streamChat(options: { base: string; model: string; messages: ChatMessage[]; temperature: number; maxTokens: number; signal: AbortSignal; onToken: (text: string) => void; tools?: ToolSpec[] }): Promise<{ toolCalls: ToolCall[] }> {
  // Tool requests arrive in pieces, by index: they are complete only when the stream ends.
  const calls: ToolCall[] = [];
  const done = () => ({ toolCalls: calls.filter((call) => call && call.function.name).map((call, i) => (call.id ? call : { ...call, id: "call_" + (i + 1) })) });
  const res = await fetch(options.base.replace(/\/+$/, "") + "/chat/completions", {
    method: "POST",
    signal: options.signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: options.model, messages: options.messages, stream: true, temperature: options.temperature, max_tokens: options.maxTokens, ...(options.tools?.length ? { tools: options.tools } : {}) }),
  });
  if (!res.ok || !res.body) throw new Error("HTTP " + res.status);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done: ended, value } = await reader.read();
    if (ended) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const s = line.trim();
      if (!s.startsWith("data:")) continue;
      const payload = s.slice(5).trim();
      if (payload === "[DONE]") return done();
      try {
        const delta = (JSON.parse(payload) as { choices?: { delta?: { content?: string; tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] } }[] }).choices?.[0]?.delta;
        if (delta?.content) options.onToken(delta.content);
        for (const part of delta?.tool_calls ?? []) {
          const at = typeof part.index === "number" ? part.index : calls.length;
          const call = (calls[at] ??= { id: "", type: "function", function: { name: "", arguments: "" } });
          if (part.id) call.id = part.id;
          if (part.function?.name) call.function.name += part.function.name;
          if (part.function?.arguments) call.function.arguments += part.function.arguments;
        }
      } catch {
        /* a partial line: the next chunk completes it */
      }
    }
  }
  return done();
}
