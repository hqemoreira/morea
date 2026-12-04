/**
 * GroqCloud OpenAI-compatible chat helper (server-only).
 * Single provider — no multi-provider selection.
 */

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const DEFAULT_MODEL = "openai/gpt-oss-20b";
const DEFAULT_TIMEOUT_MS = 25000;
const DEFAULT_MAX_TOKENS = 2048;
const RETRY_DELAY_MS = 1500;

class LlmError extends Error {
  /**
   * @param {string} message Sanitized message — never include keys or prompts
   * @param {{ code?: string, status?: number }} [opts]
   */
  constructor(message, opts) {
    super(message);
    this.name = "LlmError";
    this.code = (opts && opts.code) || "provider";
    this.status = opts && opts.status;
  }
}

function getApiKey() {
  const key = (process.env.GROQ_API_KEY || "").trim();
  return key || null;
}

function getModel() {
  const model = (process.env.GROQ_MODEL || "").trim();
  return model || DEFAULT_MODEL;
}

function getTimeoutMs() {
  const raw = Number(process.env.GROQ_TIMEOUT_MS);
  if (Number.isFinite(raw) && raw >= 3000 && raw <= 60000) return raw;
  return DEFAULT_TIMEOUT_MS;
}

function sleep(ms) {
  return new Promise(function (resolve) {
    setTimeout(resolve, ms);
  });
}

function shouldRetry(status) {
  return status === 429 || (status >= 500 && status <= 599);
}

/**
 * One chat completion expecting JSON text in choices[0].message.content.
 * At most one retry on 429 / 5xx. No retry on other 4xx.
 *
 * @param {{ messages: Array<{role: string, content: string}>, temperature?: number, maxTokens?: number, timeoutMs?: number }} args
 * @returns {Promise<{ content: string, provider: "groq", model: string }>}
 */
async function chatCompletionJSON(args) {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new LlmError("GROQ_API_KEY is not configured", { code: "missing_key", status: 503 });
  }

  const model = getModel();
  const temperature = typeof args.temperature === "number" ? args.temperature : 0.4;
  const maxTokens =
    typeof args.maxTokens === "number" ? args.maxTokens : DEFAULT_MAX_TOKENS;
  const timeoutMs =
    typeof args.timeoutMs === "number" ? args.timeoutMs : getTimeoutMs();

  const payload = JSON.stringify({
    model: model,
    messages: args.messages,
    temperature: temperature,
    max_tokens: maxTokens,
    response_format: { type: "json_object" }
  });

  let attempt = 0;
  let lastStatus;

  while (attempt < 2) {
    attempt += 1;
    const controller = new AbortController();
    const timer = setTimeout(function () {
      controller.abort();
    }, timeoutMs);

    let response;
    try {
      response = await fetch(GROQ_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + apiKey
        },
        body: payload,
        signal: controller.signal
      });
    } catch (err) {
      clearTimeout(timer);
      if (err && err.name === "AbortError") {
        throw new LlmError("Groq request timed out", { code: "timeout" });
      }
      throw new LlmError("Groq request failed", { code: "network" });
    } finally {
      clearTimeout(timer);
    }

    lastStatus = response.status;

    if (response.ok) {
      let data;
      try {
        data = await response.json();
      } catch (_parseErr) {
        throw new LlmError("Groq returned non-JSON envelope", {
          code: "parse",
          status: lastStatus
        });
      }

      const content =
        data &&
        data.choices &&
        data.choices[0] &&
        data.choices[0].message &&
        data.choices[0].message.content;

      if (typeof content !== "string" || !content.trim()) {
        throw new LlmError("Groq returned empty content", {
          code: "parse",
          status: lastStatus
        });
      }

      return { content: content.trim(), provider: "groq", model: model };
    }

    // Drain body without logging it
    await response.text().catch(function () {
      return "";
    });

    if (lastStatus === 402) {
      throw new LlmError("Groq quota or payment required", {
        code: "payment",
        status: 402
      });
    }

    if (shouldRetry(lastStatus) && attempt < 2) {
      console.error("[llm]", "groq", lastStatus, "retry");
      await sleep(RETRY_DELAY_MS);
      continue;
    }

    const code =
      lastStatus === 429
        ? "rate_limit"
        : lastStatus >= 500
          ? "provider"
          : "client";
    console.error("[llm]", "groq", lastStatus, code);
    throw new LlmError("Groq request failed (" + lastStatus + ")", {
      code: code,
      status: lastStatus
    });
  }

  throw new LlmError("Groq request failed (" + (lastStatus || "unknown") + ")", {
    code: "provider",
    status: lastStatus
  });
}

module.exports = {
  LlmError,
  chatCompletionJSON,
  getApiKey,
  getModel,
  GROQ_URL,
  DEFAULT_MODEL
};
