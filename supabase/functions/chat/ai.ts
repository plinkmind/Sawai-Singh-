// GENERATED from supabase/functions/_shared/ai.ts by `npm run sync:shared`. Do not edit here.
// Talks to any OpenAI-compatible chat API, so you can use a free model of your choice:
//   Ollama on your own computer or server (address ends in /v1), Groq, OpenRouter,
//   Google Gemini's OpenAI endpoint, LM Studio, vLLM …
// The same file is used by the "chat" and "autopilot" functions (keep both copies equal).
// deno-lint-ignore-file no-explicit-any

export type AIConfig = { baseUrl: string; model: string; key: string };
export type ChatMsg = { role: "system" | "user" | "assistant"; content: string };

// Reads the AI settings (Bot knowledge → AI model). Returns null when no AI is set up.
export async function loadAIConfig(db: any): Promise<AIConfig | null> {
  const { data: s } = await db.from("bot_settings").select("ai_base_url, ai_model, ai_has_key").eq("id", 1).maybeSingle();
  if (!s?.ai_base_url?.trim() || !s?.ai_model?.trim()) return null;
  let key = "";
  if (s.ai_has_key) {
    const { data } = await db.from("app_secrets").select("secret").eq("name", "ai_key").maybeSingle();
    key = data?.secret ?? "";
  }
  return { baseUrl: s.ai_base_url.trim(), model: s.ai_model.trim(), key };
}

const REASONING = /gpt-oss|deepseek-r1|qwen3|qwq|reasoning/i;
const PRIVATE = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|\[?::1\]?$|.*\.local$|.*\.internal$)/i;

// "https://x.trycloudflare.com" → ".../v1/chat/completions"; "…/v1" → "…/v1/chat/completions"
export function chatEndpoint(base: string): string {
  let u: URL;
  try {
    u = new URL(base.trim());
  } catch {
    throw new Error("The AI address is not a valid web address.");
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error("The AI address must start with https://");
  if (PRIVATE.test(u.hostname)) {
    throw new Error(
      "Supabase can't reach your computer's own address (localhost). Share Ollama with a tunnel (see SETUP-AUTOPILOT.md) and paste the https address here.",
    );
  }
  let path = u.pathname.replace(/\/+$/, "");
  if (!/\/chat\/completions$/.test(path)) {
    if (/\/(v1|openai|api\/v1|v1beta\/openai)$/.test(path)) path += "/chat/completions";
    else path += "/v1/chat/completions";
  }
  u.pathname = path;
  return u.toString();
}

export async function aiChat(
  cfg: AIConfig,
  messages: ChatMsg[],
  opts: { json?: boolean; maxTokens?: number; timeoutMs?: number } = {},
): Promise<string> {
  const url = chatEndpoint(cfg.baseUrl);
  const call = async (withFormat: boolean) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 50000);
    try {
      const res = await fetch(url, {
        method: "POST",
        signal: ctrl.signal,
        headers: {
          "content-type": "application/json",
          ...(cfg.key ? { authorization: `Bearer ${cfg.key}` } : {}),
        },
        body: JSON.stringify({
          model: cfg.model,
          messages,
          temperature: 0.3,
          // reasoning models (gpt-oss, deepseek-r1, qwen3) think first: give them room and ask for short thinking
          max_tokens: REASONING.test(cfg.model) ? Math.max(1500, (opts.maxTokens ?? 600) * 3) : opts.maxTokens ?? 600,
          ...(/gpt-oss/i.test(cfg.model) ? { reasoning_effort: "low" } : {}),
          stream: false,
          ...(withFormat ? { response_format: { type: "json_object" } } : {}),
        }),
      });
      const text = await res.text();
      return { ok: res.ok, status: res.status, text };
    } catch (e) {
      const aborted = e instanceof DOMException && e.name === "AbortError";
      throw new Error(aborted ? "The AI model took too long to answer." : `Could not reach the AI model (${(e as Error).message}).`);
    } finally {
      clearTimeout(timer);
    }
  };

  let r = await call(!!opts.json);
  // some servers don't support response_format → ask again without it
  if (!r.ok && opts.json && (r.status === 400 || r.status === 422)) r = await call(false);
  if (!r.ok) {
    let msg = r.text.slice(0, 300);
    try {
      const j = JSON.parse(r.text);
      msg = j?.error?.message ?? j?.error ?? j?.message ?? msg;
    } catch { /* not json */ }
    if (cfg.key) msg = String(msg).split(cfg.key).join("••••");
    if (r.status === 401 || r.status === 403) throw new Error(`The AI service refused the key (${r.status}). Check the AI key.`);
    if (r.status === 404) throw new Error(`AI model or address not found (404): ${msg}. Check the address and the model name.`);
    if (r.status === 429) throw new Error("The AI service says too many requests (429). Free plans have limits; it will try again later.");
    throw new Error(`AI service error ${r.status}: ${msg}`);
  }
  let data: any;
  try {
    data = JSON.parse(r.text);
  } catch {
    throw new Error("The AI address did not return an OpenAI-compatible answer. For Ollama the address must end in /v1.");
  }
  const content = String(data?.choices?.[0]?.message?.content ?? "");
  // reasoning models (deepseek-r1, qwen3) put their thinking in <think>…</think>
  return content.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

// JSON from a model answer, even when it adds ```json fences or a sentence around it
export function parseJsonLoose(text: string): any | null {
  const t = String(text ?? "").replace(/```(?:json)?/gi, "").trim();
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try {
    return JSON.parse(t.slice(a, b + 1));
  } catch {
    return null;
  }
}
