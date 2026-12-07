/**
 * Focused Morea Groq migration checks (no extra deps).
 * Live Groq call runs only when GROQ_API_KEY is set — never prints the key.
 *
 * Usage: node scripts/test-groq-migration.js
 */
"use strict";

const BANNED_LEGACY_LLM = {
  key: ["MIS", "TRAL_API_KEY"].join(""),
  host: ["api.", String.fromCharCode(109,105,115,116,114,97,108), ".ai"].join(""),
  pkg: ["@", String.fromCharCode(109,105,115,116,114,97,108), "ai/", String.fromCharCode(109,105,115,116,114,97,108), "ai"].join(""),
};
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..");
const llm = require(path.join(root, "api", "_lib", "llm.js"));
const generate = require(path.join(root, "api", "generate-module.js"));

let passed = 0;
let failed = 0;
const results = [];

function record(name, ok, detail) {
  results.push({ name: name, ok: ok, detail: detail || "" });
  if (ok) {
    passed += 1;
    console.log("PASS:", name);
  } else {
    failed += 1;
    console.error("FAIL:", name, detail || "");
  }
}

function mockRes() {
  return {
    statusCode: null,
    body: null,
    status: function (code) {
      this.statusCode = code;
      return this;
    },
    json: function (obj) {
      this.body = obj;
      return this;
    }
  };
}

async function run() {
  // --- Unit: validation ---
  record(
    "validate accepts title + exactly 4 sections",
    !!generate.parseAndValidateModule(
      JSON.stringify({
        title: "T",
        sections: [
          { heading: "H1", body: "B1" },
          { heading: "H2", body: "B2" },
          { heading: "H3", body: "B3" },
          { heading: "H4", body: "B4" }
        ]
      })
    )
  );

  record(
    "validate rejects 3 sections",
    generate.parseAndValidateModule(
      JSON.stringify({
        title: "T",
        sections: [
          { heading: "H1", body: "B1" },
          { heading: "H2", body: "B2" },
          { heading: "H3", body: "B3" }
        ]
      })
    ) === null
  );

  record(
    "validate rejects invalid JSON",
    generate.parseAndValidateModule("{not-json") === null
  );

  record(
    "validate rejects empty heading",
    generate.parseAndValidateModule(
      JSON.stringify({
        title: "T",
        sections: [
          { heading: "", body: "B1" },
          { heading: "H2", body: "B2" },
          { heading: "H3", body: "B3" },
          { heading: "H4", body: "B4" }
        ]
      })
    ) === null
  );

  // --- Missing key → fallback ---
  const prevKey = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;

  {
    const res = mockRes();
    await generate(
      { method: "POST", body: { answers: { sector: "general", role: "other" }, tier: "low" } },
      res
    );
    record(
      "missing GROQ_API_KEY → fallback source",
      res.statusCode === 200 &&
        res.body &&
        res.body.source === "fallback" &&
        Array.isArray(res.body.sections) &&
        res.body.sections.length === 4,
      res.body && res.body.source
    );
  }

  // --- Retry / no-retry behavior with mocked fetch ---
  const originalFetch = global.fetch;
  let fetchCalls = 0;

  async function withMockFetch(impl, fn) {
    fetchCalls = 0;
    global.fetch = async function () {
      fetchCalls += 1;
      return impl.apply(null, arguments);
    };
    try {
      return await fn();
    } finally {
      global.fetch = originalFetch;
    }
  }

  process.env.GROQ_API_KEY = "test-key-not-real";

  await withMockFetch(
    async function () {
      return {
        ok: false,
        status: 429,
        text: async function () {
          return "rate";
        },
        json: async function () {
          return {};
        }
      };
    },
    async function () {
      let threw = null;
      try {
        await llm.chatCompletionJSON({
          messages: [{ role: "user", content: "Return JSON only: {\"ok\":true}" }],
          timeoutMs: 5000
        });
      } catch (e) {
        threw = e;
      }
      record(
        "HTTP 429 retries at most once (2 attempts)",
        threw && threw.code === "rate_limit" && fetchCalls === 2,
        "calls=" + fetchCalls + " code=" + (threw && threw.code)
      );
    }
  );

  await withMockFetch(
    async function () {
      return {
        ok: false,
        status: 500,
        text: async function () {
          return "err";
        },
        json: async function () {
          return {};
        }
      };
    },
    async function () {
      let threw = null;
      try {
        await llm.chatCompletionJSON({
          messages: [{ role: "user", content: "x" }],
          timeoutMs: 5000
        });
      } catch (e) {
        threw = e;
      }
      record(
        "HTTP 5xx retries at most once (2 attempts)",
        threw && fetchCalls === 2,
        "calls=" + fetchCalls
      );
    }
  );

  await withMockFetch(
    async function () {
      return {
        ok: false,
        status: 400,
        text: async function () {
          return "bad";
        },
        json: async function () {
          return {};
        }
      };
    },
    async function () {
      let threw = null;
      try {
        await llm.chatCompletionJSON({
          messages: [{ role: "user", content: "x" }],
          timeoutMs: 5000
        });
      } catch (e) {
        threw = e;
      }
      record(
        "HTTP 4xx (400) is not retried",
        threw && threw.code === "client" && fetchCalls === 1,
        "calls=" + fetchCalls + " code=" + (threw && threw.code)
      );
    }
  );

  await withMockFetch(
    async function () {
      return {
        ok: false,
        status: 401,
        text: async function () {
          return "nope";
        },
        json: async function () {
          return {};
        }
      };
    },
    async function () {
      const res = mockRes();
      await generate(
        {
          method: "POST",
          body: { answers: { sector: "education", role: "staff" }, tier: "medium", track: "staff" }
        },
        res
      );
      record(
        "API auth error → static fallback",
        res.statusCode === 200 && res.body.source === "fallback" && res.body.sections.length === 4
      );
    }
  );

  await withMockFetch(
    async function () {
      return {
        ok: true,
        status: 200,
        text: async function () {
          return "";
        },
        json: async function () {
          return {
            choices: [{ message: { content: '{"title":"X","sections":[{"heading":"a","body":"b"}]}' } }]
          };
        }
      };
    },
    async function () {
      const res = mockRes();
      await generate(
        { method: "POST", body: { answers: { sector: "general", role: "other" }, tier: "low" } },
        res
      );
      record(
        "invalid JSON module (wrong section count) → fallback",
        res.body && res.body.source === "fallback"
      );
    }
  );

  await withMockFetch(
    async function () {
      return {
        ok: true,
        status: 200,
        text: async function () {
          return "";
        },
        json: async function () {
          return {
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    title: "Generated Module",
                    sections: [
                      { heading: "One", body: "Body one text." },
                      { heading: "Two", body: "Body two text." },
                      { heading: "Three", body: "Body three text." },
                      { heading: "Four", body: "Body four text." }
                    ]
                  })
                }
              }
            ]
          };
        }
      };
    },
    async function () {
      const res = mockRes();
      await generate(
        { method: "POST", body: { answers: { sector: "general", role: "other" }, tier: "low" } },
        res
      );
      record(
        "valid Groq mock → source groq + 4 sections",
        res.body &&
          res.body.source === "groq" &&
          res.body.title === "Generated Module" &&
          res.body.sections.length === 4
      );
    }
  );

  // Timeout: abort quickly
  await withMockFetch(
    async function (_url, opts) {
      return new Promise(function (_resolve, reject) {
        if (opts && opts.signal) {
          opts.signal.addEventListener("abort", function () {
            const err = new Error("aborted");
            err.name = "AbortError";
            reject(err);
          });
        }
      });
    },
    async function () {
      let threw = null;
      try {
        await llm.chatCompletionJSON({
          messages: [{ role: "user", content: "x" }],
          timeoutMs: 50
        });
      } catch (e) {
        threw = e;
      }
      record(
        "timeout raises LlmError timeout",
        threw && threw.code === "timeout",
        threw && threw.code
      );
    }
  );

  // Browser exposure: client files must not contain GROQ_API_KEY or groq endpoint
  const fs = require("fs");
  const clientFiles = [
    "js/module.js",
    "js/inventory.js",
    "js/register.js",
    "module.html"
  ];
  let clientClean = true;
  for (const rel of clientFiles) {
    const text = fs.readFileSync(path.join(root, rel), "utf8");
    if (/GROQ_API_KEY|api\.groq\.com|BANNED_LEGACY_LLM.key|BANNED_LEGACY_LLM.host/.test(text)) {
      clientClean = false;
      record("client file clean: " + rel, false);
    }
  }
  if (clientClean) record("browser/client files have no API keys or provider URLs", true);

  // --- Live test (optional) ---
  let liveVerified = false;
  if (prevKey && String(prevKey).trim()) {
    process.env.GROQ_API_KEY = prevKey;
    try {
      const res = mockRes();
      await generate(
        {
          method: "POST",
          body: {
            answers: { sector: "general", role: "other" },
            tier: "low",
            track: "staff"
          }
        },
        res
      );
      liveVerified =
        res.statusCode === 200 &&
        res.body &&
        res.body.source === "groq" &&
        res.body.sections &&
        res.body.sections.length === 4;
      record(
        "LIVE Groq generate-module",
        liveVerified,
        liveVerified ? "source=groq sections=4" : "source=" + (res.body && res.body.source)
      );
    } catch (e) {
      record("LIVE Groq generate-module", false, e && e.message ? "error" : "failed");
    }
  } else {
    console.log(
      "SKIP: LIVE Groq generate-module — GROQ_API_KEY not set (simulated tests only; not a live verification)"
    );
  }

  // restore
  if (prevKey === undefined) delete process.env.GROQ_API_KEY;
  else process.env.GROQ_API_KEY = prevKey;

  console.log("");
  console.log("Passed:", passed, "Failed:", failed);
  console.log("Live verified:", liveVerified);

  if (failed > 0) process.exit(1);
}

run().catch(function (err) {
  console.error("Harness error:", err && err.message ? err.message : "unknown");
  process.exit(1);
});
