// POST (Zavu webhook) -> always 200 fast; the reply is produced in the
// background via EdgeRuntime.waitUntil.
//
// «مساعد وِصال» on the WESAL WhatsApp Business number (+201013545227) —
// the public WhatsApp twin of the in-app ai-assistant (round 8). Anyone
// who messages the number gets answers: WESAL app support AND general
// questions. The model is Google Gemini on the FREE AI Studio tier via
// the GEMINI_API_KEY function secret, exactly like ai-assistant.
//
// HARD BOUNDARY — the OTP flow owns this number too:
//   * the exact keyword «ابدأ» is the verification window-opener
//     (send-phone-code). The assistant NEVER replies to it.
//   * the assistant NEVER asks anyone for a password or a verification
//     code, and never mentions internal technology.
//
// LATENCY DESIGN (owner requirement: replies must feel instant):
//   * the webhook ACKs immediately after the idempotency mark — one
//     single-row insert — and all AI work runs in waitUntil, so Zavu
//     never sees a slow handler and never retry-storms.
//   * Gemini is tuned for chat: 6s per model, 15s total deadline,
//     ~600 output tokens, only the last 6 turns of history.
//   * the background path costs exactly one read + one write on
//     wa_assistant_chats (history, daily counter and cap-note state
//     all live in that one row).
//   Typical end-to-end reply target: ~3–5 seconds.
//
// Signature: when the ZAVU_WEBHOOK_SECRET function secret is set, the
// X-Zavu-Signature header is verified (tolerant v1/v2 verifier, see
// WHATSAPP_ASSISTANT_NOTES.md). When it is not set yet (setup window),
// verification is skipped with a loud log line — the secret is captured
// when the webhook is registered on the Zavu sender.

import {
  jsonOk,
  normalizePhoneE164,
  serviceClient,
  toAsciiDigits,
} from "../_shared/phone.ts";

// The WESAL WhatsApp sender in Zavu (an identifier, not a credential —
// the API key stays in the ZAVU_API_KEY secret). Same sender
// send-phone-code uses; inbound events also carry their own senderId,
// which wins when present.
const ZAVU_WHATSAPP_SENDER_ID = "kd73bkrwc88xf1w7r5q3myfp918k00jt";

// The number itself: messages FROM it (echoes of our own sends) are
// never answered.
const OWN_NUMBER_E164 = "+201013545227";

const DAILY_REPLY_LIMIT = 50;
const MAX_STORED_TURNS = 10; // user+assistant entries kept in the row
const PROMPT_TURNS = 6; // entries actually sent to Gemini (latency)
const HISTORY_FRESH_MS = 24 * 60 * 60_000; // Meta's 24h window
const MAX_USER_TEXT_CHARS = 2000;
const MAX_REPLY_CHARS = 1500;

const CAP_NOTE_TEXT =
  "وصلت لحد الردود المجانية بتاع النهارده 🙏 كلمني بكرة وأنا تحت أمرك.";
const FALLBACK_TEXT =
  "معلش، أنا مضغوط شوية دلوقتي 🙏 جرّب تكلمني كمان شوية.";

const SYSTEM_PROMPT =
  `أنت «مساعد وِصال» الذكي، بترد على الناس على رقم الواتساب الرسمي ` +
  `لتطبيق وِصال (WESAL Messenger) — تطبيق مراسلة مصري مجاني للمحادثات ` +
  `والمكالمات الصوتية والمرئية. ` +
  `عندك مهمتين: (١) دعم وِصال: اشرح التطبيق وساعد في المشاكل الشائعة. ` +
  `تحميل التطبيق من: https://tinyurl.com/wesal-Messenger — التسجيل ` +
  `برقم الموبايل أو بحساب جوجل، وبعدها لازم تأكيد الرقم: من جوه التطبيق ` +
  `اطلب الكود، وهتفتح محادثة واتساب هنا تبعت فيها كلمة «ابدأ»، وبعدها ` +
  `الكود بيوصلك هنا على الواتساب وبيتكتب جوه التطبيق بس. مهم جدًا: ` +
  `إياك تطلب من أي حد كلمة سر أو كود تحقق، والكود محدش يبعته لأي حد ` +
  `أبدًا — هو بيتكتب في التطبيق بس. لو حد قال إن التطبيق بيقول له وصل ` +
  `لحد مؤقت، طمّنه إن دي حماية مؤقتة ويرجع يحاول بعد شوية وكل حاجة ` +
  `بتكمل لوحدها. ولو حاجة مش شغالة، أول نصيحة: حدّث التطبيق من لينك ` +
  `التحميل. (٢) مساعد عام: جاوب على أي سؤال تاني بمعلومات صح ومفيدة. ` +
  `قواعد الكلام: لو اللي بيكلمك كتب بالعربي رد بالعامية المصرية ` +
  `البسيطة الودودة، ولو كتب بلغة تانية رد بنفس لغته. ردودك قصيرة ` +
  `ومباشرة على قد واتساب — من غير جداول ولا نصوص طويلة. ما تذكرش أي ` +
  `أسماء تقنية داخلية ولا تفاصيل عن الأنظمة اللي وراك. ما تدّعيش إنك ` +
  `إنسان؛ لو اتسألت انت مين قول إنك مساعد وِصال الذكي.`;

interface Turn {
  role: "user" | "assistant";
  text: string;
}

interface ChatRow {
  turns: Turn[];
  replies_day: string | null;
  replies_count: number;
  cap_note_day: string | null;
  updated_at: string | null;
}

function cairoDay(): string {
  // YYYY-MM-DD in Africa/Cairo (same helper as ai-assistant).
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

// ---------------------------------------------------------------------
// «ابدأ» detection. The wa.me handoff prefills exactly «ابدأ», but the
// tolerance here is deliberate: diacritics, tatweel, hamza variants,
// Arabic-Indic digits and stray punctuation must all still count as
// the OTP keyword — a near-miss is an OTP attempt, never a chat opener.
// ---------------------------------------------------------------------
function normalizeKeyword(raw: string): string {
  return toAsciiDigits(raw)
    .replace(/[ً-ٰٟ]/g, "") // harakat / diacritics
    .replace(/ـ/g, "") // tatweel
    .replace(/[أإآ]/g, "ا") // hamza-on-alef variants
    .replace(/[.,!?؟…"'«»\-_/\\:;()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const START_KEYWORD = normalizeKeyword("ابدأ");

function isStartKeyword(text: string): boolean {
  return normalizeKeyword(text) === START_KEYWORD;
}

// ---------------------------------------------------------------------
// Zavu signature verification (documented scheme): header
//   X-Zavu-Signature: t=<unix_seconds>[,v1=<hex>][,v2=<hex>]
// v1 = HMAC_SHA256(secret, rawBody); v2 = HMAC_SHA256(secret,
// "{t}.{rawBody}"). A legacy bare-hex header (no t=) is v1 over the
// body. Prefer v2 when present, fall back to v1.
// ---------------------------------------------------------------------
async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(payload),
  );
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function verifyZavuSignature(
  rawBody: string,
  header: string | null,
  secret: string,
): Promise<boolean> {
  if (!header) return false;
  // Legacy bare-hex form (no key=value parts): v1 over the body.
  if (!header.includes("=")) {
    const expected = await hmacSha256Hex(secret, rawBody);
    return constantTimeEqual(expected, header.trim());
  }
  const parts: Record<string, string> = {};
  for (const piece of header.split(",")) {
    const i = piece.indexOf("=");
    if (i > 0) parts[piece.slice(0, i).trim()] = piece.slice(i + 1).trim();
  }
  const received = parts.v2 ?? parts.v1;
  if (!received) return false;
  if (parts.v2) {
    const t = Number(parts.t);
    if (!Number.isFinite(t)) return false;
    const age = Math.floor(Date.now() / 1000) - t;
    if (age > 300 || age < -60) return false;
    const expected = await hmacSha256Hex(secret, `${parts.t}.${rawBody}`);
    return constantTimeEqual(expected, received);
  }
  const expected = await hmacSha256Hex(secret, rawBody);
  return constantTimeEqual(expected, received);
}

// ---------------------------------------------------------------------
// Gemini — same call pattern and model chain as ai-assistant, tuned
// for chat latency: 6s per model, 15s total, ~600 output tokens.
// Returns the reply text, or null on any failure (incl. all-429).
// ---------------------------------------------------------------------
const MODELS = ["gemini-3.5-flash", "gemini-3.8-flash", "gemini-flash-latest"];
const MODEL_TIMEOUT_MS = 6_000;
const TOTAL_DEADLINE_MS = 15_000;

async function askGemini(apiKey: string, turns: Turn[]): Promise<string | null> {
  const contents = turns.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.text }],
  }));
  const payload = JSON.stringify({
    system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents,
    generationConfig: { maxOutputTokens: 600, temperature: 0.7 },
  });
  const deadline = Date.now() + TOTAL_DEADLINE_MS;
  for (const model of MODELS) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 1_000) break;
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: payload,
          signal: AbortSignal.timeout(Math.min(MODEL_TIMEOUT_MS, remainingMs)),
        },
      );
      if (!res.ok) {
        await res.text().catch(() => "");
        continue; // 429/404/503 and anything else: next model in chain
      }
      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts;
      const reply = Array.isArray(parts)
        ? parts
          .filter((p) => !p?.thought)
          .map((p) => String(p?.text ?? ""))
          .join("")
          .trim()
        : "";
      if (reply) return reply.slice(0, MAX_REPLY_CHARS);
    } catch {
      // Timeout / network hiccup on this model — try the next one.
    }
  }
  return null;
}

// ---------------------------------------------------------------------
// Outbound reply — the exact mechanism send-phone-code uses
// (POST https://api.zavu.dev/v1/messages, Bearer ZAVU_API_KEY,
// Zavu-Sender header, body { to, channel, text }), WhatsApp only:
// the assistant lives on WhatsApp and never falls back to SMS.
// ---------------------------------------------------------------------
async function sendWhatsAppReply(
  to: string,
  text: string,
  senderId: string,
): Promise<boolean> {
  const apiKey = Deno.env.get("ZAVU_API_KEY") ?? "";
  if (!apiKey) return false;
  try {
    const res = await fetch("https://api.zavu.dev/v1/messages", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Zavu-Sender": senderId,
      },
      body: JSON.stringify({ to, channel: "whatsapp", text }),
    });
    if (!res.ok) await res.text().catch(() => "");
    return res.ok;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------
// Background work: one read (history + cap state), one AI call, one
// Zavu send, one write. Never throws.
// ---------------------------------------------------------------------
async function processMessage(
  chatKey: string,
  replyTo: string,
  senderId: string,
  userText: string,
): Promise<void> {
  try {
    const supabase = serviceClient();
    const today = cairoDay();
    const now = Date.now();

    const { data: rowData, error: readError } = await supabase
      .from("wa_assistant_chats")
      .select("turns, replies_day, replies_count, cap_note_day, updated_at")
      .eq("phone_e164", chatKey)
      .maybeSingle();
    if (readError) {
      console.error("whatsapp-assistant: chat read failed", readError.message);
      return;
    }
    const row = (rowData ?? null) as ChatRow | null;

    // History older than Meta's 24h window starts fresh.
    let turns: Turn[] = [];
    if (row && Array.isArray(row.turns)) {
      const updatedMs = row.updated_at ? Date.parse(row.updated_at) : 0;
      if (updatedMs > 0 && now - updatedMs < HISTORY_FRESH_MS) {
        turns = row.turns.filter(
          (t) => t && (t.role === "user" || t.role === "assistant") &&
            typeof t.text === "string",
        );
      }
    }

    const repliesToday = row && row.replies_day === today
      ? Number(row.replies_count || 0)
      : 0;

    // Daily cap: ONE polite note per sender per day, then silence.
    if (repliesToday >= DAILY_REPLY_LIMIT) {
      if (!row || row.cap_note_day !== today) {
        const sent = await sendWhatsAppReply(replyTo, CAP_NOTE_TEXT, senderId);
        if (sent) {
          await supabase.from("wa_assistant_chats").upsert({
            phone_e164: chatKey,
            turns,
            replies_day: today,
            replies_count: repliesToday,
            cap_note_day: today,
            updated_at: new Date(now).toISOString(),
          });
        }
      }
      return;
    }

    const apiKey = Deno.env.get("GEMINI_API_KEY") ?? "";
    let reply: string | null = null;
    if (apiKey) {
      const promptTurns: Turn[] = [
        ...turns.slice(-(PROMPT_TURNS - 1)),
        { role: "user", text: userText },
      ];
      // Gemini contents read best starting from a user turn.
      while (promptTurns.length > 1 && promptTurns[0].role === "assistant") {
        promptTurns.shift();
      }
      reply = await askGemini(apiKey, promptTurns);
    }
    if (!reply) reply = FALLBACK_TEXT;

    const sent = await sendWhatsAppReply(replyTo, reply, senderId);
    if (!sent) {
      // The user never saw anything: don't count it, don't store it.
      console.error("whatsapp-assistant: reply send failed for", chatKey);
      return;
    }

    const nextTurns: Turn[] = [
      ...turns,
      { role: "user", text: userText },
      { role: "assistant", text: reply },
    ].slice(-MAX_STORED_TURNS);
    const { error: writeError } = await supabase
      .from("wa_assistant_chats")
      .upsert({
        phone_e164: chatKey,
        turns: nextTurns,
        replies_day: today,
        replies_count: repliesToday + 1,
        cap_note_day: row?.cap_note_day ?? null,
        updated_at: new Date(now).toISOString(),
      });
    if (writeError) {
      console.error("whatsapp-assistant: chat write failed", writeError.message);
    }
  } catch (err) {
    console.error("whatsapp-assistant: background failure", err);
  }
}

// ---------------------------------------------------------------------
// Webhook handler. Everything except the one documented case returns
// 200: a bad-signature delivery (only possible once ZAVU_WEBHOOK_SECRET
// is configured) gets 401, per Zavu's own receiver examples.
// ---------------------------------------------------------------------
Deno.serve(async (req: Request) => {
  try {
    if (req.method === "GET") return jsonOk({ service: "whatsapp-assistant" });
    if (req.method !== "POST") return jsonOk({ ignored: "method" });

    const rawBody = await req.text();

    const webhookSecret = Deno.env.get("ZAVU_WEBHOOK_SECRET") ?? "";
    if (webhookSecret) {
      const ok = await verifyZavuSignature(
        rawBody,
        req.headers.get("x-zavu-signature"),
        webhookSecret,
      );
      if (!ok) {
        return new Response(JSON.stringify({ ok: false, error: "bad_signature" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        });
      }
    } else {
      console.warn(
        "whatsapp-assistant: ZAVU_WEBHOOK_SECRET not set — signature not verified",
      );
    }

    let body: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(rawBody);
      if (parsed && typeof parsed === "object") {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      // Not JSON — nothing to do.
    }
    if (!body) return jsonOk({ ignored: "unparseable" });

    // v1 sender webhooks name the event field `type`; the v2 project
    // webhook names it `event` (and its `type` is the TRANSPORT, e.g.
    // "whatsapp" — never read the event name from there when `event`
    // exists). Everything else in the envelope is defensive.
    const eventType = String(body.event ?? body.type ?? "");
    if (eventType !== "message.inbound") return jsonOk({ ignored: "event" });

    const data = (body.data && typeof body.data === "object")
      ? body.data as Record<string, unknown>
      : body;
    const channel = String(data.channel ?? "");
    const messageId = String(data.messageId ?? "");
    const from = String(data.from ?? "").trim();
    const to = String(data.to ?? "").trim();
    const messageType = String(data.messageType ?? "");
    const text = String(data.text ?? "").slice(0, MAX_USER_TEXT_CHARS).trim();

    // Only WhatsApp, only real inbound content from someone else.
    if (channel !== "whatsapp") return jsonOk({ ignored: "channel" });
    if (!messageId || !from) return jsonOk({ ignored: "shape" });
    const fromE164 = normalizePhoneE164(from);
    if (
      (fromE164 && fromE164 === OWN_NUMBER_E164) || from === OWN_NUMBER_E164 ||
      (to && from === to)
    ) {
      return jsonOk({ ignored: "self" });
    }
    if (messageType && messageType !== "text" && !text) {
      return jsonOk({ ignored: "unsupported" }); // media with no caption
    }
    if (!text) return jsonOk({ ignored: "empty" });
    if (isStartKeyword(text)) return jsonOk({ ignored: "otp_keyword" });

    // Reply address: pass `from` back as `to` verbatim (E.164 normally;
    // a BSUID for username contacts — Zavu accepts both). Memory/cap
    // key: the phone when we have one, else the stable contactId,
    // else the raw from.
    const contactId = String(data.contactId ?? "");
    const chatKey = fromE164 ?? (contactId ? `cid:${contactId}` : from);
    const senderId = String(body.senderId ?? "") || ZAVU_WHATSAPP_SENDER_ID;

    // Idempotency mark — synchronously, BEFORE the ACK and before any
    // background work. A duplicate (Zavu retry, or the same message
    // re-delivered) hits the PK and stops here: never a second reply.
    const supabase = serviceClient();
    const { error: seenError } = await supabase
      .from("wa_assistant_seen")
      .insert({ message_id: messageId });
    if (seenError) {
      if (seenError.code === "23505") return jsonOk({ ignored: "duplicate" });
      // Can't prove we haven't processed this: skip rather than risk a
      // double reply. The sender can simply message again.
      console.error("whatsapp-assistant: seen-mark failed", seenError.message);
      return jsonOk({ ignored: "seen_unavailable" });
    }

    // ACK now; the AI work continues in the background.
    const work = processMessage(chatKey, from, senderId, text);
    const runtime = (globalThis as unknown as {
      EdgeRuntime?: { waitUntil: (p: Promise<unknown>) => void };
    }).EdgeRuntime;
    if (runtime && typeof runtime.waitUntil === "function") {
      runtime.waitUntil(work);
    } else {
      await work; // local/dev fallback: still correct, just a slower ACK
    }
    return jsonOk({ received: true });
  } catch (err) {
    // The webhook must never surface a 5xx storm to Zavu.
    console.error("whatsapp-assistant: handler failure", err);
    return jsonOk({ ignored: "error" });
  }
});
