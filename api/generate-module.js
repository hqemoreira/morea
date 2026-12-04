const fs = require("fs");
const path = require("path");
const { chatCompletionJSON, getApiKey, LlmError } = require("./_lib/llm");

const curriculum = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "data", "fallback-curriculum.json"), "utf8")
);

const SYSTEM_PROMPT =
  'You are an EU AI Act Article 4 literacy educator for a non-commercial educational prototype called Morea Evidence Pack. Respond only with valid JSON matching: {"title": string, "sections": [{"heading": string, "body": string}]}. Write exactly 4 sections, each 2-4 sentences, practical and specific. Never claim the reader is compliant. No sales language. Return JSON only.';

function buildPrompt(sector, role, tier, track) {
  const trackLine =
    track === "partner_ops"
      ? "Write for a partner or ops lead who must organise literacy measures, keep an AI-use inventory, and produce a dated evidence-style record. Emphasise oversight, documentation habits, and proportionate measures — not model internals."
      : "Write for a staff member who uses AI tools in daily work. Emphasise practical habits, human review, data care, and knowing when to escalate — not model internals.";

  return (
    'Write a 10-minute EU AI Act Article 4 AI-literacy training module for an employee in the "' +
    sector.replace(/_/g, " ") +
    '" sector, working as "' +
    role +
    '", literacy track "' +
    track +
    '", at a company classified with "' +
    tier +
    '" Article 4 exposure. ' +
    trackLine +
    " Cover: what Article 4 requires of their role, where AI shows up in their daily work, practical habits, and what good documentation looks like. Keep it concrete and specific to their sector."
  );
}

function withTrackIntro(fallback, track) {
  const copy = JSON.parse(JSON.stringify(fallback));
  if (track === "partner_ops") {
    copy.title = (copy.title || "AI Literacy") + " — Partner / ops";
    if (copy.sections && copy.sections[0]) {
      copy.sections[0].heading = "What Article 4 asks of partners and ops leads";
      copy.sections[0].body =
        "Article 4 requires providers and deployers to take literacy measures for people who use AI on their behalf. As a partner or ops lead, your job is not to become a machine-learning engineer — it is to make sure measures exist, match real tools and roles, and leave a dated record you can show. This module is educational practice for that habit.";
    }
    if (copy.sections && copy.sections[3]) {
      copy.sections[3].heading = "What an evidence-style record looks like";
      copy.sections[3].body =
        "A useful practice pack lists which AI tools are in use, who completed a role-aware literacy path, quiz confirmation, and optionally a short internal use policy. Treat any demo export as illustrative — not a conformity assessment or legal advice.";
    }
  } else {
    copy.title = (copy.title || "AI Literacy") + " — Staff user";
  }
  return copy;
}

/**
 * Validate model JSON against the Morea module contract.
 * Requires title + exactly four sections with string heading/body.
 * @returns {{ title: string, sections: Array<{heading: string, body: string}> } | null}
 */
function parseAndValidateModule(content) {
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch (_err) {
    return null;
  }

  if (!parsed || typeof parsed !== "object") return null;
  if (typeof parsed.title !== "string" || !parsed.title.trim()) return null;
  if (!Array.isArray(parsed.sections) || parsed.sections.length !== 4) return null;

  const sections = [];
  for (let i = 0; i < 4; i++) {
    const s = parsed.sections[i];
    if (!s || typeof s !== "object") return null;
    if (typeof s.heading !== "string" || !s.heading.trim()) return null;
    if (typeof s.body !== "string" || !s.body.trim()) return null;
    sections.push({ heading: s.heading.trim(), body: s.body.trim() });
  }

  return { title: parsed.title.trim(), sections: sections };
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }
  body = body || {};

  const answers = body.answers || {};
  const sector = curriculum[answers.sector] ? answers.sector : "general";
  const role = answers.role || "other";
  const tier = body.tier || "low";
  const track =
    body.track === "partner_ops" ||
    role === "partner_ops" ||
    role === "founder" ||
    role === "compliance"
      ? "partner_ops"
      : "staff";
  const fallback = withTrackIntro(curriculum[sector], track);

  if (!getApiKey()) {
    res.status(200).json(Object.assign({}, fallback, { source: "fallback", track: track }));
    return;
  }

  try {
    const result = await chatCompletionJSON({
      temperature: 0.4,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: buildPrompt(sector, role, tier, track) }
      ]
    });

    const validated = parseAndValidateModule(result.content);
    if (!validated) {
      throw new LlmError("Malformed module JSON", { code: "parse" });
    }

    res.status(200).json(
      Object.assign({}, validated, { source: "groq", track: track })
    );
  } catch (err) {
    if (err && err.name === "LlmError") {
      console.error("[generate-module]", err.code || "provider", err.status || "");
    } else {
      console.error("[generate-module]", "unexpected");
    }
    res.status(200).json(Object.assign({}, fallback, { source: "fallback", track: track }));
  }
};

// Exported for focused tests (Node require of this file still returns the handler)
module.exports.parseAndValidateModule = parseAndValidateModule;
module.exports.buildPrompt = buildPrompt;
module.exports.withTrackIntro = withTrackIntro;
module.exports.SYSTEM_PROMPT = SYSTEM_PROMPT;
