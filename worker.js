// AR News — Cloudflare Worker (স্ট্যাটিক অ্যাসেটসহ একই "ar-news" Worker প্রজেক্টে চলে)
// নীতি: মানুষ ও গুগল-সহ সব বট একই কন্টেন্ট পায় — কোনো ইউজার-এজেন্ট ভিত্তিক আলাদা আচরণ নেই (ক্লোকিং নয়)
// ১) /news/ID.html — ফাইল থাকলে সেটাই; না থাকলে (নতুন পোস্ট) Firebase থেকে শেয়ার্ড news-template.mjs দিয়ে বানিয়ে দেয় (স্ট্যাটিক বিল্ডের সাথে একই HTML)
// ২) পুরোনো /feed.html?post=ID লিংক — স্থায়ী (301) রিডাইরেক্ট /news/ID.html-এ, সবার জন্য
// ৩) বাকি সবকিছু env.ASSETS (আপনার সাইটের ফাইল) থেকে যায়

import core from "./article-core.js";
import { pageHTML, relatedHTML } from "./news-template.mjs";
import { sitemapXml, newsSitemapXml, rssXml, robotsTxt, NEWS_WINDOW_MS } from "./seo-xml.mjs";

const SITE = "https://arnews.info";
const DB = "https://ar-news-ai-default-rtdb.firebaseio.com";

const esc = core.esc;

const isPublished = (p) => p && (p.status === "published" || p.published === true);

async function getPost(id) {
  if (!/^[\w-]+$/.test(id)) return null;
  // Firebase-এ সাময়িক সমস্যা হলে ৩ বার চেষ্টা; তবুও না হলে ত্রুটি ছুড়ি (৪০৪ নয়!) — যাতে "নেই" ভেবে ভুল পেজ ক্যাশ না হয়
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(`${DB}/posts/${id}.json`, {
        headers: { "cache-control": "no-cache" },
        cf: { cacheTtl: -1, cacheEverything: false }, // Cloudflare-এর ক্যাশ এড়িয়ে সবসময় সতেজ তথ্য
      });
      if (res.ok) {
        const p = await res.json();
        return isPublished(p) ? p : null;
      }
      if (res.status < 500 && res.status !== 429) return null; // ৪০১/৪০৩/৪০৪ ইত্যাদি = সত্যিই নেই/অনুমতি নেই
    } catch (e) { /* নেটওয়ার্ক ত্রুটি — আবার চেষ্টা */ }
    await new Promise((r) => setTimeout(r, 250 * (i + 1)));
  }
  throw new Error("firebase unavailable");
}

// পেজের HTML এখন শেয়ার্ড news-template.mjs থেকে আসে (build-news.mjs-এর সাথে হুবহু এক)।

function htmlResponse(html) {
  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=UTF-8",
      // ব্রাউজারে ১ মিনিট, Cloudflare-এ ১ মিনিট — নতুন/সম্পাদিত পোস্ট প্রায় সাথে সাথে দেখা যায়
      "cache-control": "public, max-age=60, s-maxage=60",
      "cloudflare-cdn-cache-control": "max-age=60",
    },
  });
}

// "পাওয়া যায়নি / সাময়িক ত্রুটি" কখনোই ক্যাশ হবে না — না হলে নতুন পোস্টের ৪০৪ ঘণ্টার পর ঘণ্টা আটকে থাকতে পারে
function noCache(res, status) {
  const h = new Headers(res.headers);
  h.set("cache-control", "no-store, no-cache, must-revalidate, max-age=0");
  h.set("cloudflare-cdn-cache-control", "no-store");
  h.set("cdn-cache-control", "no-store");
  h.delete("etag");
  h.delete("last-modified");
  if (status === 503) h.set("retry-after", "5");
  return new Response(res.body, { status: status || res.status, headers: h });
}

// ============================================================
// AI ড্রাফট সিস্টেম — শুধু অ্যাডমিনের জন্য: অ্যাডমিন শিরোনাম দিলে তবেই কাজ শুরু (অটো-পোস্ট নেই)
// এন্ডপয়েন্ট (সব POST, শুধু লগইন-করা অ্যাডমিন): /api/ai/report (শিরোনাম → যাচাই → সংবাদ), /api/ai/draft, /api/ai/xpost, /api/ai/image, /api/ai/upload (ImgBB-তে ছবি), /api/ai/newsroom (সেটিং/রান/ইতিহাস), /api/ai/status
// দরকারি সেটিং (Cloudflare ড্যাশবোর্ড → Worker → Settings):
//   Secret : GEMINI_API_KEY
//   Text   : FIREBASE_API_KEY (আপনার config.js-এর apiKey)
//   ঐচ্ছিক : ADMIN_UIDS (UID কমা দিয়ে) — না দিলে ডাটাবেসের users/UID/role === "admin" দেখে অ্যাডমিন চেনা হয়
//   ঐচ্ছিক : REPORT_LIMIT (দৈনিক রিপোর্ট, ডিফল্ট ৩০), REPORT_TIMEOUT_MIN (মিনিট, ডিফল্ট ১০)
//   Text   : GEMINI_MODEL (ঐচ্ছিক; কমা দিয়ে একাধিক মডেল দিলে আগেরটা না চললে পরেরটা চেষ্টা হয়)
//   Binding: Workers AI → ভেরিয়েবল নাম AI (ছবির জন্য, এবং লেখক হিসেবেও চাইলে)
//   Secret : FIREBASE_SA (সার্ভিস-অ্যাকাউন্ট JSON) — ড্রাফট, পোস্ট ও নিউজরুমের অবস্থা লেখার জন্য
//   Secret : IMGBB_API_KEY — ছবি আপলোডের জন্য (ব্রাউজারে নয়, শুধু এখানে)
//   Text   : AI_MODEL (ঐচ্ছিক) — Workers AI-এর লেখক-মডেল; ঐচ্ছিক: CATEGORIES, MIN_SOURCES, MIN_QA_SCORE, SUBREQUEST_LIMIT
// ============================================================

const DEFAULT_CATEGORIES = [
  "জাতীয়", "আন্তর্জাতিক", "রাজনীতি", "অর্থনীতি", "খেলা",
  "বিনোদন", "প্রযুক্তি", "শিক্ষা", "স্বাস্থ্য", "সাধারণ",
];

const jsonRes = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=UTF-8", "cache-control": "no-store" },
  });


// ============================================================
// সুরক্ষা-সহায়ক: রেট লিমিট, বডি-সীমা, নিরাপদ ত্রুটি-বার্তা, অ্যাডমিন অডিট লগ
// ============================================================
const httpError = (status, message) => Object.assign(new Error(message), { status });

// অনুরোধ-সীমা (IP বা UID ধরে)। Cloudflare Rate Limiting binding (env.RATE_LIMITER) থাকলে সেটিও ব্যবহার হয়;
// না থাকলেও Worker-আইসোলেটের মেমরি-ভিত্তিক সীমা কাজ করে (best-effort: আইসোলেট-প্রতি; পুরো-বিশ্বের সীমার জন্য binding দিন — docs দেখুন)।
const _rl = new Map();
const tooMany = (retry) =>
  new Response(JSON.stringify({ error: "অনেক বেশি অনুরোধ — একটু পরে আবার চেষ্টা করুন" }), {
    status: 429,
    headers: { "content-type": "application/json; charset=UTF-8", "cache-control": "no-store", "retry-after": String(Math.max(1, retry | 0)) },
  });
async function rateLimit(env, request, bucket, limit, windowSec, who) {
  const key = `${bucket}:${who || request.headers.get("cf-connecting-ip") || "0"}`;
  if (env && env.RATE_LIMITER && typeof env.RATE_LIMITER.limit === "function") {
    try { const r = await env.RATE_LIMITER.limit({ key }); if (r && r.success === false) return tooMany(windowSec); } catch (e) { /* binding ত্রুটি: মেমরি-সীমায় নামি */ }
  }
  const now = Date.now();
  let e = _rl.get(key);
  if (!e || e.reset <= now) { e = { n: 0, reset: now + windowSec * 1000 }; _rl.set(key, e); }
  e.n++;
  if (_rl.size > 5000) for (const [k, v] of _rl) if (v.reset <= now) _rl.delete(k);
  return e.n > limit ? tooMany((e.reset - now) / 1000) : null;
}

// ডেটা-সীমা মেনে JSON পড়া (Content-Length না থাকলেও স্ট্রিম গুনে থামে)
async function readJson(request, max) {
  const len = Number(request.headers.get("content-length") || 0);
  if (len > max) throw httpError(413, "অনুরোধ অনেক বড়");
  if (!request.body) return {};
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) { try { await reader.cancel(); } catch (e) {} throw httpError(413, "অনুরোধ অনেক বড়"); }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.length; }
  const text = new TextDecoder().decode(buf);
  if (!text.trim()) return {};
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch (e) { throw httpError(400, "অনুরোধের JSON ভুল"); }
}

// ত্রুটি-বার্তা থেকে গোপন কী/টোকেন মুছে ক্লায়েন্টকে দেওয়া
const safeMsg = (e) =>
  String((e && e.message) || e || "ত্রুটি")
    .replace(/([?&](?:key|access_token|token)=)[^&\s"']+/gi, "$1***")
    .replace(/Bearer\s+[\w.-]+/gi, "Bearer ***")
    .slice(0, 300);

// অ্যাডমিন অডিট লগ: adminAudit/{pushId} — শুধু সার্ভিস-অ্যাকাউন্ট লেখে, শুধু অ্যাডমিন পড়ে (Rules দেখুন)। IP সরাসরি নয়, হ্যাশ।
async function auditLog(env, admin, request, path, input, status) {
  if (!env.FIREBASE_SA) return;
  try {
    const ip = request.headers.get("cf-connecting-ip") || "";
    const detail = {};
    if (path.endsWith("/report")) detail.topic = String(input.title || input.topic || "").slice(0, 80);
    else if (path.endsWith("/newsroom")) { detail.action = String(input.action || "get").slice(0, 20); if (input.topic) detail.topic = String(input.topic).slice(0, 80); }
    else if (path.endsWith("/draft")) detail.hasUrl = !!input.url;
    else if (path.endsWith("/upload")) detail.bytes = String(input.image || "").length;
    else if (path.endsWith("/image")) detail.prompt = String(input.prompt || "").slice(0, 60);
    await fb(env, "POST", "adminAudit", {
      at: Date.now(),
      uid: admin.localId,
      email: admin.email || "",
      path,
      status,
      ip: ip ? await sha1("ip:" + ip) : "",
      ...detail,
    });
  } catch (e) { console.error("audit failed", safeMsg(e)); }
}
// ৯০ দিনের পুরোনো অডিট এন্ট্রি মোছা (প্রতিদিন একবার, cron থেকে)
async function pruneAudit(env) {
  const cutoff = Date.now() - 90 * 86400000;
  const old = await fb(env, "GET", "adminAudit", undefined, `orderBy=${encodeURIComponent('"at"')}&endAt=${cutoff}&limitToFirst=200&`);
  const upd = {};
  for (const k of Object.keys(old || {})) upd[`adminAudit/${k}`] = null;
  if (Object.keys(upd).length) await fb(env, "PATCH", "", upd);
  return Object.keys(upd).length;
}

// Firebase লগইন টোকেন যাচাই (ক্যাশসহ; নিষ্ক্রিয় অ্যাকাউন্ট বাতিল) → ব্যবহারকারী বা null
const _tokCache = new Map(); // টোকেন-হ্যাশ → { u, exp } (৩০ সেকেন্ড; অযথা Google lookup এড়াতে)
async function lookupUser(request, env) {
  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token || token.length > 4096 || !env.FIREBASE_API_KEY) return null;
  const h = await sha1(token);
  const now = Date.now();
  const hit = _tokCache.get(h);
  if (hit && hit.exp > now) return hit.u;
  let res;
  try {
    res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${env.FIREBASE_API_KEY}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idToken: token }),
      signal: AbortSignal.timeout(8000),
    });
  } catch (e) { return null; }
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  const u = data && data.users && data.users[0];
  if (!u || u.disabled) return null;
  if (_tokCache.size > 500) for (const [k, v] of _tokCache) if (v.exp <= now) _tokCache.delete(k);
  _tokCache.set(h, { u, exp: now + 30000 });
  return u;
}

// অ্যাডমিন = বৈধ লগইন-টোকেন + (ADMIN_UIDS-এ UID, অথবা ডাটাবেসে users/UID/role === "admin")
async function requireAdmin(request, env) {
  const u = await lookupUser(request, env);
  if (!u) return null;
  const allowed = String(env.ADMIN_UIDS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowed.includes(u.localId)) return u;
  // ADMIN_UIDS না থাকলে বা তালিকায় না মিললে: ডাটাবেসে users/UID/role === "admin" কি না দেখা (সাইটের রুলসের মতোই)
  try {
    if (env.FIREBASE_SA) {
      const role = await fb(env, "GET", `users/${encodeURIComponent(u.localId)}/role`);
      if (role === "admin") return u;
    }
  } catch (e) { /* অনুমতি নেই ধরা হবে */ }
  return null;
}

// মডেল-তালিকা: আগেরটা না চললে (৪০৪ = নেই, ৪২৯ = কোটা শেষ, ৫০৩ = ব্যস্ত) পরেরটা চেষ্টা করে।
// কোটা মডেল-ভিত্তিক, তাই এক মডেলে শেষ হলেও অন্যটায় চলতে পারে। নিজের তালিকা দিতে GEMINI_MODEL-এ কমা দিয়ে লিখুন।
// এই Worker Google Search-টুল ব্যবহার করে না — সূত্র আসে RSS থেকে, তাই সব কলই "সার্চ ছাড়া"।
// নিচের তালিকা ফ্রি-টিয়ারে সস্তা মডেল আগে রাখে। সীমার সংখ্যা GEMINI_FREE_LIMITS-এ; AI Studio → Rate limit পেজের সাথে মিলিয়ে নিন (মডেলের নামও সেখানে যাচাই করুন)।
const WRITE_MODELS = ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-3.6-flash"];

const listFrom = (v) => String(v).split(",").map((s) => s.trim()).filter(Boolean);

// ---------- ব্যবহার-হিসাব (অ্যাডমিন প্যানেলে দেখানোর জন্য): Firebase `aiStatus` ----------
// এটা শুধু এই Worker-এর নিজের গোনা কল; Google-এর আসল কোটা দেখতে AI Studio → Rate limit পেজ।
const GEMINI_FREE_LIMITS = {
  "gemini-3.1-flash-lite": { rpd: 500, rpm: 15 },
  "gemini-3.5-flash-lite": { rpd: 500, rpm: 15 },
  "gemini-3.8-flash": { rpd: 20, rpm: 5 },
  "gemini-3.6-flash": { rpd: 20, rpm: 5 },
};
let _u = { gemini: {}, workers: { ok: 0, fail: 0, inTok: 0, outTok: 0 } }; // এই isolate-এর জমা-হওয়া গণনা
function noteGemini(model, status, meta) {
  const m = _u.gemini[model] || (_u.gemini[model] = { ok: 0, e429: 0, e404: 0, eOther: 0, inTok: 0, outTok: 0 });
  if (status === "ok") {
    m.ok += 1;
    m.inTok += Number(meta && meta.promptTokenCount) || 0;
    m.outTok += Number(meta && meta.candidatesTokenCount) || 0;
  } else if (status === 429) m.e429 += 1;
  else if (status === 404) m.e404 += 1;
  else m.eOther += 1;
}

// Firebase কী-তে . $ # [ ] / চলে না — মডেলের নামে "." (যেমন gemini-3.1-flash-lite) থাকায় আগে পুরো লেখাই ব্যর্থ হতো
const fbKey = (m) => String(m).replace(/[.$#\[\]\/]/g, "_");
const freshUsage = () => ({ gemini: {}, workers: { ok: 0, fail: 0, inTok: 0, outTok: 0 } });

async function flushStatus(env, entry) {
  // এই মুহূর্তের গণনা আলাদা করে নিয়ে গ্লোবাল শূন্য করি (এরপর অন্য রিকোয়েস্টের গণনা নতুনটায় জমবে, হারাবে না)
  const snap = _u;
  _u = freshUsage();
  try {
    const today = dhakaDate();
    const cur = (await fb(env, "GET", "aiStatus")) || {};
    const oldLog = Array.isArray(cur.log) ? cur.log : Object.values(cur.log || {});
    if (cur.date !== today) await fb(env, "PATCH", "", { "aiStatus/date": today, "aiStatus/usage": null }); // নতুন দিন
    const upd = {};
    // সার্ভার-সাইড ইনক্রিমেন্ট: একসাথে একাধিক রিকোয়েস্ট লিখলেও কেউ কারও সংখ্যা মুছে দেয় না
    const inc = (path, n) => { if (n) upd[`aiStatus/usage/${path}`] = { ".sv": { increment: n } }; };
    for (const [model, v] of Object.entries(snap.gemini)) {
      for (const k of ["ok", "e429", "e404", "eOther", "inTok", "outTok"]) inc(`gemini/${fbKey(model)}/${k}`, v[k] || 0);
    }
    for (const k of ["ok", "fail", "inTok", "outTok"]) inc(`workers/${k}`, snap.workers[k] || 0);
    upd["aiStatus/log"] = (entry ? [{ at: Date.now(), ...entry }, ...oldLog] : oldLog).slice(0, 30);
    await fb(env, "PATCH", "", upd);
  } catch (e) {
    // লেখা না গেলে গণনা ফেরত জমা রাখি, পরের বার আবার চেষ্টা হবে
    for (const [model, v] of Object.entries(snap.gemini)) {
      const m = _u.gemini[model] || (_u.gemini[model] = { ok: 0, e429: 0, e404: 0, eOther: 0, inTok: 0, outTok: 0 });
      for (const k of Object.keys(m)) m[k] += v[k] || 0;
    }
    for (const k of Object.keys(_u.workers)) _u.workers[k] += snap.workers[k] || 0;
  }
}

class QuotaError extends Error {
  constructor(msg) { super(msg); this.name = "QuotaError"; this.quota = true; }
}

async function callGemini(env, body, signal) {
  if (!env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY সেট করা নেই");
  const models = env.GEMINI_MODEL ? listFrom(env.GEMINI_MODEL) : WRITE_MODELS;
  const failed = [];
  for (const model of models) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
        body: JSON.stringify(body),
        signal,
      }
    );
    if (res.ok) {
      const j = await res.json();
      noteGemini(model, "ok", j && j.usageMetadata);
      return j;
    }
    noteGemini(model, res.status);
    const txt = await res.text();
    const toolUnsupported = res.status === 400 && /search|grounding|tool/i.test(txt);
    if ([404, 429, 503].includes(res.status) || toolUnsupported) {
      failed.push(`${model}: ${res.status}`);
      continue;
    }
    throw new Error(`Gemini (${model}) ${res.status}: ${txt.slice(0, 300)}`);
  }
  const quota = failed.some((f) => f.endsWith(": 429"));
  const msg =
    (quota ? "Gemini-র কোটা শেষ" : "কোনো Gemini মডেল পাওয়া যায়নি") +
    ` (${failed.join(", ")}) — AI Studio-র Rate limit পেজ দেখুন`;
  throw quota ? new QuotaError(msg) : new Error(msg);
}

const geminiText = (d) =>
  ((d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || [])
    .map((p) => p.text || "")
    .join("");

function parseJSONLoose(t) {
  const s = t.replace(/```json|```/g, "").trim();
  const a = s.indexOf("{");
  const b = s.lastIndexOf("}");
  if (a < 0 || b < 0) throw new Error("AI-এর উত্তর পড়া যায়নি");
  return JSON.parse(s.slice(a, b + 1));
}

// ---------- SSRF সুরক্ষা: বাইরের (অ্যাডমিনের দেওয়া/ফিড-থেকে-আসা) লিংক আনার আগে ঠিকানা যাচাই ----------
// ব্লক: localhost/.local/.internal, প্রাইভেট ও লুপব্যাক ও লিংক-লোকাল (169.254.x.x মেটাডেটা সহ) IP, অস্বাভাবিক পোর্ট, ইউজার/পাসওয়ার্ডসহ লিংক,
// এবং প্রতিটি redirect-এর গন্তব্য (নিজে হাতে অনুসরণ, সর্বোচ্চ ৪ ধাপ)। অ্যাডমিনের লিংকে DNS-ও যাচাই হয় (ডোমেইন প্রাইভেট IP-তে গেলে ব্লক)।
class UrlBlockedError extends Error { constructor(m) { super(m); this.blocked = true; } }
const BLOCKED_HOST_RE = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|private|invalid|test|example)$/i;
function ipv4Blocked(ip) {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((x) => !Number.isInteger(x) || x < 0 || x > 255)) return true;
  const [a, b, c] = p;
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 192 && b === 0 && c <= 2) || (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113);
}
// IPv6: শুধু গ্লোবাল ইউনিকাস্ট (2000::/3) অনুমোদিত; তা থেকেও ডকুমেন্টেশন (2001:db8), Teredo (2001:0::/32), 6to4 (2002::/16) বাদ। বাকি সব (::1, fe80, fc00/7, ::ffff:v4 ইত্যাদি) ব্লক
function ipv6Blocked(h) {
  const g = h.replace(/^\[|\]$/g, "").toLowerCase();
  const parts = g.split(":");
  const first = parseInt(parts[0] || "0", 16), second = parseInt(parts[1] || "0", 16);
  if (!(first >= 0x2000 && first <= 0x3fff)) return true;
  if (first === 0x2002 || (first === 0x2001 && (second === 0 || second === 0xdb8))) return true;
  return false;
}
function assertSafeUrl(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch (e) { throw new UrlBlockedError("লিংক সঠিক নয়"); }
  const deny = (why) => { throw new UrlBlockedError(`এই লিংক নিরাপত্তার কারণে অনুমোদিত নয় (${why})`); };
  if (u.protocol !== "http:" && u.protocol !== "https:") deny("শুধু http/https");
  if (u.username || u.password) deny("ইউজার/পাসওয়ার্ডসহ লিংক");
  if (u.port && !["80", "443", "8080", "8443"].includes(u.port)) deny("অস্বাভাবিক পোর্ট");
  const host = u.hostname.replace(/\.$/, "").toLowerCase();
  if (!host) deny("হোস্ট নেই");
  if (host.startsWith("[")) { if (ipv6Blocked(host)) deny("প্রাইভেট/বিশেষ IPv6"); return u; }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) { if (ipv4Blocked(host)) deny("প্রাইভেট/বিশেষ IP"); return u; } // দশমিক/হেক্স/অক্টাল রূপ URL পার্সারই ডটেড IP বানিয়ে দেয়
  if (!host.includes(".") || BLOCKED_HOST_RE.test(host)) deny("অভ্যন্তরীণ হোস্টনেম");
  return u;
}
async function dnsAddrs(host, type) {
  const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error("DNS");
  const j = await r.json();
  const want = type === "A" ? 1 : 28;
  return (j.Answer || []).filter((x) => x.type === want).map((x) => String(x.data));
}
// ডোমেইন সত্যিই পাবলিক IP-তে যায় কি না (ব্যর্থ হলে নিরাপদ দিকে: ব্লক)
async function assertPublicDns(host) {
  if (host.startsWith("[") || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return;
  let a = [], aaaa = [];
  try { [a, aaaa] = await Promise.all([dnsAddrs(host, "A"), dnsAddrs(host, "AAAA")]); }
  catch (e) { throw new UrlBlockedError("ঠিকানা (DNS) যাচাই করা যায়নি"); }
  if (!a.length && !aaaa.length) throw new UrlBlockedError("ঠিকানাটি পাওয়া যায়নি");
  if (a.some(ipv4Blocked) || aaaa.some((x) => ipv6Blocked(`[${x}]`))) throw new UrlBlockedError("এই লিংক নিরাপত্তার কারণে অনুমোদিত নয় (ডোমেইন প্রাইভেট IP-তে যায়)");
}
// redirect নিজে অনুসরণ: প্রতিটি ধাপের ঠিকানা আবার যাচাই
async function safeFetch(raw, { dns = false, maxHops = 4 } = {}) {
  let cur = raw;
  const checked = new Set();
  for (let hop = 0; hop <= maxHops; hop++) {
    const url = assertSafeUrl(cur);
    if (dns && !checked.has(url.hostname)) { await assertPublicDns(url.hostname.toLowerCase()); checked.add(url.hostname); }
    const res = await fetch(url.href, { headers: { "user-agent": "Mozilla/5.0 ARNewsBot" }, redirect: "manual", signal: AbortSignal.timeout(8000) });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get("location");
      try { if (res.body) await res.body.cancel(); } catch (e) { /* ignore */ }
      if (!loc) throw new UrlBlockedError("redirect-এর গন্তব্য নেই");
      cur = new URL(loc, url).href;
      continue;
    }
    return { res, url: url.href };
  }
  throw new UrlBlockedError("অতিরিক্ত redirect");
}
// বডি সর্বোচ্চ max বাইট পর্যন্ত পড়া (বিশাল ফাইলে মেমরি/সময় নষ্ট ঠেকাতে)
async function readLimited(res, max = 1500000) {
  if (!res.body) return await res.text();
  const reader = res.body.getReader();
  const dec = new TextDecoder("utf-8", { fatal: false });
  let out = "", got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.byteLength;
    out += dec.decode(value, { stream: true });
    if (got >= max) { try { await reader.cancel(); } catch (e) { /* ignore */ } break; }
  }
  return out;
}
const isTextual = (res) => { const ct = res.headers.get("content-type") || ""; return !ct || /text\/html|text\/plain|application\/xhtml\+xml/i.test(ct); };

// লিংক থেকে সাদামাটা লেখা বের করা (অ্যাডমিনের দেওয়া লিংক — SSRF-সুরক্ষিত)
async function textFromUrl(u) {
  let got;
  try { got = await safeFetch(String(u).trim(), { dns: true }); }
  catch (e) { if (e && e.blocked) throw e; throw new Error("লিংকটি খোলা যায়নি"); }
  const res = got.res;
  if (!res.ok) throw new Error("লিংকটি খোলা যায়নি");
  if (!isTextual(res)) throw new Error("লিংকটি ওয়েব-পেজ নয় (শুধু টেক্সট/HTML পড়া যায়)");
  const html = await readLimited(res);
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 12000);
}

// ---------- X (Twitter)-এর প্রকৃত গণনা (twitter-text v3 নিয়ম; সীমা ২৮০ ওজন) ----------
// JS-এর .length ঠিক নয়। X যা করে: ১) NFC স্বাভাবিকীকরণ (বাংলা য় ড় ঢ় ভেঙে ২ কোড-পয়েন্ট হয়); ২) U+0000–10FF, 2000–200D, 2010–201F, 2032–2037 ওজন ১ (বাংলা সহ), বাকি সব ওজন ২ (CJK, "…" ইত্যাদি);
// ৩) ইমোজি (ZWJ/স্কিন-টোন/পতাকা/কীক্যাপসহ) একটিই = ২; ৪) লিংক (https://… বা arnews.info ধরনের) যত লম্বাই হোক = ২৩।
const X_LIMIT = 280;
const X_URL = /(?:https?:\/\/[^\s<>"'‘’“”]+|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|org|net|info|edu|gov|io|co|me|tv|news|bd|uk|us|in|app|dev|xyz|online|site|live|ly|gl|be|to|fm|ai)(?![a-z0-9-])(?::\d+)?(?:\/[^\s<>"'‘’“”]*)?)/iy;
const X_EMOJI = /(?:\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*)/uy;
function xCpWeight(cp) {
  return cp <= 4351 || (cp >= 8192 && cp <= 8205) || (cp >= 8208 && cp <= 8223) || (cp >= 8242 && cp <= 8247) ? 1 : 2;
}
function xTokens(text) {
  const t = String(text == null ? "" : text).normalize("NFC");
  const out = [];
  let i = 0;
  while (i < t.length) {
    if (i === 0 || !/[A-Za-z0-9_@#.\-\/]/.test(t[i - 1])) {
      X_URL.lastIndex = i;
      const m = X_URL.exec(t);
      if (m) {
        const s = m[0].replace(/[.,;:!?)\]}।"'’”]+$/, "");
        if (s.length > 3) { out.push({ s, w: 23 }); i += s.length; continue; }
      }
    }
    X_EMOJI.lastIndex = i;
    const e = X_EMOJI.exec(t);
    if (e && !(e[0].codePointAt(0) < 0x2000 && e[0].indexOf("\uFE0F") < 0 && !/^[\u{1F1E6}-\u{1F1FF}]/u.test(e[0]) && e[0].length === 1)) { out.push({ s: e[0], w: 2 }); i += e[0].length; continue; }
    const cp = t.codePointAt(i);
    const ch = String.fromCodePoint(cp);
    out.push({ s: ch, w: xCpWeight(cp) });
    i += ch.length;
  }
  return out;
}
const xWeight = (text) => xTokens(text).reduce((a, k) => a + k.w, 0);
// সীমার মধ্যে ছাঁটা: লিংক/ইমোজি মাঝখানে ভাঙে না; শব্দের মাঝে কাটলে শেষ আধাশব্দ বাদ; শেষে "…" (ওজন ২)
function xTrim(text, max = X_LIMIT) {
  const toks = xTokens(text);
  if (toks.reduce((a, k) => a + k.w, 0) <= max) return String(text);
  let w = 0, s = "";
  for (const k of toks) { if (w + k.w > max - 2) break; w += k.w; s += k.s; }
  return s.replace(/\s+\S*$/, "").trimEnd() + "…";
}

// ---------- AI কল: আগে Gemini (সার্চ ছাড়া), ব্যর্থ হলে Cloudflare Workers AI ----------
// Workers AI চালু করতে: Worker → Settings → Bindings-এ AI (আছে) + Variable AI_MODEL = মডেলের নাম (যেমন @cf/...)
async function aiText(env, prompt, { temperature = 0.3, json = false, signal, prefer } = {}) {
  // prefer: "workers" হলে আগে Workers AI, না পারলে নিচের স্বাভাবিক পথ (Gemini → Workers AI)
  if (prefer === "workers" && env.AI && env.AI_MODEL) {
    try {
      const r0 = await aiRun(env, String(env.AI_MODEL).trim(), {
        messages: [{ role: "user", content: prompt }],
        max_tokens: Number(env.AI_MAX_TOKENS || 6000),
        temperature,
      });
      _u.workers.ok += 1;
      _u.workers.inTok += Number(r0 && r0.usage && r0.usage.prompt_tokens) || 0;
      _u.workers.outTok += Number(r0 && r0.usage && r0.usage.completion_tokens) || 0;
      let o0 = r0 && (r0.response ?? (r0.choices && r0.choices[0] && r0.choices[0].message && r0.choices[0].message.content) ?? (r0.result && r0.result.response));
      if (o0 && typeof o0 === "object") o0 = JSON.stringify(o0);
      if (o0 && String(o0).trim()) return String(o0);
    } catch (e0) {
      _u.workers.fail += 1;
    }
  }
  let gErr = null;
  try {
    const d = await callGemini(
      env,
      {
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature, ...(json ? { responseMimeType: "application/json" } : {}) },
      },
      signal
    );
    const t = geminiText(d);
    if (t) return t;
    gErr = new Error("Gemini খালি উত্তর দিয়েছে");
  } catch (e) {
    if (e && (e.name === "TimeoutError" || e.name === "AbortError")) throw e;
    gErr = e;
  }
  if (env.AI && env.AI_MODEL) {
    try {
      const r = await aiRun(env, String(env.AI_MODEL).trim(), {
        messages: [{ role: "user", content: prompt }],
        max_tokens: Number(env.AI_MAX_TOKENS || 6000),
        temperature,
      });
      _u.workers.ok += 1;
      _u.workers.inTok += Number(r && r.usage && r.usage.prompt_tokens) || 0;
      _u.workers.outTok += Number(r && r.usage && r.usage.completion_tokens) || 0;
      let out = r && (r.response ?? (r.choices && r.choices[0] && r.choices[0].message && r.choices[0].message.content) ?? (r.result && r.result.response));
      if (out && typeof out === "object") out = JSON.stringify(out);
      if (out && String(out).trim()) return String(out);
      throw new Error("Workers AI খালি উত্তর দিয়েছে");
    } catch (e2) {
      _u.workers.fail += 1;
      const msg = `Gemini: ${(gErr && gErr.message) || gErr} | Workers AI: ${(e2 && e2.message) || e2}`;
      throw gErr && gErr.quota ? new QuotaError(msg) : new Error(msg);
    }
  }
  throw gErr;
}

async function aiJSON(env, prompt, opts = {}) {
  const t = await aiText(env, prompt, { json: true, ...opts });
  try {
    return parseJSONLoose(t);
  } catch (e) {
    // Workers AI-এর উত্তর JSON না হলে একবার Gemini দিয়ে আবার
    if (opts.prefer === "workers") return parseJSONLoose(await aiText(env, prompt, { json: true, ...opts, prefer: "gemini" }));
    throw e;
  }
}

// ---------- সূত্র সংগ্রহ (সার্চ ছাড়া): সংবাদ পেজের লেখা + শিরোনাম ----------
// ---------- পেজ থেকে সংবাদের লেখা: শুধু <p> নয় — JSON-LD articleBody, <article>, div/span/li-ভিত্তিক সাইটও ----------
function decodeEnt(t) {
  return String(t).replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").replace(/&quot;|&#34;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (m, n) => { try { return String.fromCodePoint(Number(n)); } catch (e) { return " "; } })
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => { try { return String.fromCodePoint(parseInt(n, 16)); } catch (e) { return " "; } });
}
function articleText(html) {
  const uniq = (a) => [...new Set(a)];
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const j = JSON.parse(m[1]);
      for (const o of Array.isArray(j) ? j : j["@graph"] || [j]) {
        const b = o && (o.articleBody || (o.mainEntity && o.mainEntity.articleBody));
        if (b && String(b).length > 300) return decodeEnt(String(b).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 3500);
      }
    } catch (e) { /* বিকৃত JSON-LD */ }
  }
  let h = html.replace(/<(script|style|noscript|nav|header|footer|aside|form|svg|iframe|figure|button)\b[\s\S]*?<\/\1>/gi, " ");
  const art = h.match(/<article\b[\s\S]*?<\/article>/i);
  if (art && art[0].length > 800) h = art[0];
  const clean = (t) => decodeEnt(t.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
  let text = uniq([...h.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => clean(m[1])).filter((t) => t.length > 25)).join("\n");
  if (text.length < 300) {
    // <p> ব্যবহার না-করা সাইট: ব্লক-ভাঙা চাঙ্ক, বাক্যের মতো লম্বা অংশ
    const chunks = h.replace(/<\/?(?:br|p|div|li|h[1-6]|section|span|td)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ").split("\n")
      .map((x) => decodeEnt(x).replace(/\s+/g, " ").trim()).filter((x) => x.length > 60 && /[।.?!]/.test(x));
    const t2 = uniq(chunks).join("\n");
    if (t2.length > text.length) text = t2;
  }
  return text.slice(0, 3500);
}

async function pageInfo(u) {
  const none = { text: "", published: 0 };
  try {
    const { res, url: finalUrl } = await safeFetch(u); // ফিডের লিংক অবিশ্বস্ত: ঠিকানা ও প্রতিটি redirect যাচাই
    if (!res.ok || !isTextual(res)) return none;
    let host = "";
    try { host = new URL(finalUrl).hostname; } catch (e) { /* ignore */ }
    if (/(^|\.)google\.com$/.test(host)) return none; // গুগল-নিউজের মাঝের পেজ — আসল লেখা নয়
    const html = await readLimited(res);
    const t = articleText(html);
    // প্রকাশের তারিখ: meta / JSON-LD / <time>
    const dm = html.match(/<meta[^>]+(?:property|name)=["'](?:article:published_time|og:article:published_time|pubdate|publishdate|DC\.date\.issued)["'][^>]*content=["']([^"']+)["']/i)
      || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']article:published_time["']/i)
      || html.match(/"datePublished"\s*:\s*"([^"]+)"/i)
      || html.match(/<time[^>]+datetime=["']([^"']+)["']/i);
    const pt = dm ? Date.parse(dm[1]) : NaN;
    return { text: t.length >= 250 ? t : "", published: isNaN(pt) || pt > Date.now() + 86400000 ? 0 : pt };
  } catch (e) {
    return none;
  }
}
async function pageText(u) { return (await pageInfo(u)).text; }

// ---------- Google News র‍্যাপার লিংক → আসল সংবাদের লিংক ----------
// news.google.com/rss/articles/ID সরাসরি fetch করলে আসল পেজে যায় না। তাই আগে ID ডিকোড (বিনা খরচে), না হলে Google-এর batchexecute (২টি অনুরোধ) দিয়ে।
const isGNews = (u) => {
  try { const x = new URL(u); return x.hostname === "news.google.com" && /\/articles\//.test(x.pathname); } catch (e) { return false; }
};
function gnewsId(u) {
  try { return new URL(u).pathname.split("/articles/")[1].split("/")[0]; } catch (e) { return ""; }
}
// পুরোনো ধরনের ID-তে আসল লিংক base64-এর ভেতরেই থাকে
function gnewsOffline(id) {
  try {
    const b = atob(id.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(id.length / 4) * 4, "="));
    let t = b.startsWith("\x08\x13\x22") ? b.slice(3) : b;
    if (t.endsWith("\xd2\x01\x00")) t = t.slice(0, -3);
    const len = t.charCodeAt(0);
    t = len >= 0x80 ? t.slice(2, len + 1) : t.slice(1, len + 1);
    if (/^https?:\/\//i.test(t)) return t;
  } catch (e) { /* নতুন ধরনের ID */ }
  return "";
}
// নতুন ধরনের ID (AU_yqL…): পেজ থেকে signature/timestamp নিয়ে Google-কে জিজ্ঞেস করা
async function gnewsOnline(id) {
  try {
    const pg = await fetch(`https://news.google.com/rss/articles/${id}?hl=en-US&gl=US&ceid=US:en`, {
      headers: { "user-agent": "Mozilla/5.0 ARNewsBot" }, signal: AbortSignal.timeout(8000),
    });
    if (!pg.ok) return "";
    const html = await pg.text();
    const sg = (html.match(/data-n-a-sg="([^"]+)"/) || [])[1];
    const ts = (html.match(/data-n-a-ts="([^"]+)"/) || [])[1];
    if (!sg || !ts) return "";
    const inner = `["garturlreq",[["X","X",["X","X"],null,null,1,1,"US:en",null,1,null,null,null,null,null,0,1],"X","X",1,[1,1,1],1,1,null,0,0,null,0],"${id}",${ts},"${sg}"]`;
    const res = await fetch("https://news.google.com/_/DotsSplashUi/data/batchexecute", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8", "user-agent": "Mozilla/5.0 ARNewsBot" },
      body: "f.req=" + encodeURIComponent(JSON.stringify([[["Fbv4je", inner, null, "generic"]]])),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return "";
    const parsed = JSON.parse((await res.text()).split("\n\n")[1]);
    const real = JSON.parse(parsed[0][2])[1];
    return /^https?:\/\//i.test(real) ? real : "";
  } catch (e) { return ""; }
}
async function resolveGNews(u) {
  const id = gnewsId(u);
  if (!id) return "";
  return gnewsOffline(id) || (await gnewsOnline(id));
}

// ---------- সূত্রের স্বাধীনতা — কোড দিয়ে যাচাই (AI-এর দেওয়া সংখ্যার ওপর নির্ভর নয়) ----------
// ধাপ ১: একই সংবাদমাধ্যমের ভিন্ন নাম/লিংক (BBC News, BBC বাংলা, bbc.com) → একটি outlet
const OUTLET_ALIAS = [
  [/reuters|রয়টার্স/i, "reuters"], [/associated\s*press|apnews|\bap\s*news\b|অ্যাসোসিয়েটেড\s*প্রেস/i, "ap"],
  [/\bafp\b|agence\s*france|এএফপি/i, "afp"], [/xinhua|সিনহুয়া/i, "xinhua"], [/anadolu|আনাদোলু/i, "anadolu"],
  [/\bbss\b|বাসস|বাংলাদেশ\s*সংবাদ\s*সংস্থা/i, "bss"], [/\bunb\b|ইউএনবি/i, "unb"],
  [/\bbbc\b|বিবিসি/i, "bbc"], [/aljazeera|al\s*jazeera|আল\s*জাজিরা/i, "aljazeera"], [/\bdw\b|dw\.com|ডয়চে\s*ভেলে|deutsche\s*welle/i, "dw"],
  [/prothom\s*alo|প্রথম\s*আলো/i, "prothomalo"], [/ittefaq|ইত্তেফাক/i, "ittefaq"], [/jugantor|যুগান্তর/i, "jugantor"],
  [/kaler\s*kantho|কালের\s*কণ্ঠ/i, "kalerkantho"], [/daily\s*star|ডেইলি\s*স্টার/i, "thedailystar"], [/dhaka\s*tribune|ঢাকা\s*ট্রিবিউন/i, "dhakatribune"],
  [/samakal|সমকাল/i, "samakal"], [/bonik\s*barta|বণিক\s*বার্তা/i, "bonikbarta"], [/jagonews|jago\s*news|জাগো\s*নিউজ/i, "jagonews"],
  [/bangladesh\s*pratidin|বাংলাদেশ\s*প্রতিদিন/i, "bdpratidin"], [/nayadiganta|নয়া\s*দিগন্ত/i, "nayadiganta"], [/inqilab|ইনকিলাব/i, "inqilab"],
];
function outletKey(it) {
  let host = "";
  try {
    const h = new URL(it.url).hostname.replace(/^www\./, "");
    if (!/(^|\.)(google|bing)\.com$/.test(h)) host = h; // র‍্যাপার লিংকের হোস্ট outlet নয়
  } catch (e) { /* ignore */ }
  const name = String(it.name || "");
  for (const [re, k] of OUTLET_ALIAS) if (re.test(name) || (host && re.test(host))) return k;
  if (host) {
    const parts = host.split(".");
    const sl = /^(co|com|org|net|gov|edu|ac)$/.test(parts[parts.length - 2] || "") ? 3 : 2;
    return parts[Math.max(0, parts.length - sl)];
  }
  const n = name.toLowerCase()
    .replace(/\b(news|bangla|bengali|english|online|24|international|world|tv|daily|the)\b/g, "")
    .replace(/বাংলা|নিউজ|অনলাইন|ডেইলি|২৪|টিভি/g, "")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
  return n || name || String(it.url || "");
}
// ধাপ ২: সংবাদ সংস্থার (Reuters/AP/AFP…) কপি হলে মূল উৎস সেই সংস্থা — পেজের লেখায় ডেটলাইন/সূত্র-উল্লেখ দেখে ধরা হয়
const WIRES = [
  ["reuters", "reuters|রয়টার্স"], ["ap", "associated press|AP|অ্যাসোসিয়েটেড প্রেস|এসোসিয়েটেড প্রেস|এপি"],
  ["afp", "AFP|এএফপি|agence france[- ]presse"], ["xinhua", "xinhua|সিনহুয়া"], ["anadolu", "anadolu|আনাদোলু"],
  ["pti", "PTI|পিটিআই"], ["ani", "ANI|এএনআই"], ["ians", "IANS|আইএএনএস"], ["unb", "UNB|ইউএনবি"], ["bss", "BSS|বাসস"],
].map(([k, alt]) => [k, new RegExp(
  `\\(\\s*(?:${alt})\\s*\\)` +
  `|(?<![\\p{L}\\p{M}])(?:${alt})\\s*[—–-]\\s` +
  `|(?:সূত্র|সুত্র|source|via|courtesy)\\s*[:：]?\\s*(?:${alt})` +
  `|(?<![\\p{L}\\p{M}])(?:${alt})(?:-?(?:এর|র))?\\s*(?:বরাতে|বরাত|প্রতিবেদনে|প্রতিবেদন|অনুযায়ী|জানায়|জানিয়েছে|জানিয়েছেন|reported|reports|said|says)` +
  `|(?:according to|reported by)\\s+(?:${alt})`, "iu")]);
function pageOrigin(ok, text) {
  if (WIRES.some(([k]) => k === ok)) return ok; // নিজেই সংবাদ সংস্থা
  const t = String(text || "").slice(0, 6000);
  for (const [k, re] of WIRES) if (re.test(t)) return k;
  return ok;
}
// ধাপ ৩: স্বাধীন "মূল উৎস" গণনা। শিরোনাম-মাত্র সূত্রের উৎস = তার outlet; পড়া পেজের উৎস = (সংস্থা হলে সংস্থা, নইলে outlet)
function nrIndependence(all, pages) {
  const byN = new Map(pages.map((p) => [p.n, p]));
  const outlets = new Set();
  const groups = new Map();
  const originByN = {}; // সূত্র-নম্বর → মূল-উৎস (দাবির প্রমাণে "কে কার কপি" দেখাতে)
  for (const it of all) {
    const ok = outletKey(it);
    outlets.add(ok);
    const pg = byN.get(it.n);
    const origin = pg ? pageOrigin(ok, pg.text) : ok;
    originByN[it.n] = origin;
    const g = groups.get(origin) || { origin, names: new Set(), read: false };
    g.names.add(String(it.name || ok));
    if (pg) g.read = true;
    groups.set(origin, g);
  }
  const arr = [...groups.values()];
  const shared = arr.filter((g) => g.names.size > 1).map((g) => `${[...g.names].slice(0, 4).join(", ")} — একই মূল উৎস (${g.origin}) ধরা হয়েছে`);
  return {
    outlets: outlets.size, origins: arr.length, readOrigins: arr.filter((g) => g.read).length, originByN,
    groups: arr.slice(0, 10).map((g) => ({ origin: g.origin, names: [...g.names].slice(0, 4), read: g.read })),
    sharedNote: shared.join(" | "),
  };
}

// items: [{name, title, url}] → {headlines (নম্বরসহ), pages, outlets, independence}
async function gatherEvidence(items, maxPages = 4) {
  // সরাসরি লিংক (Bing ইত্যাদি) আগে; Google News র‍্যাপার পরে
  const ordered = items.slice(0, 12).sort((a, b) => Number(isGNews(a.url)) - Number(isGNews(b.url)));
  const all = ordered.map((it, i) => ({ ...it, n: i + 1 }));
  const seen = new Set();
  const uniq = [];
  for (const it of all) {
    const k = outletKey(it); // একই outlet-এর দুটি লিংক আলাদা সূত্র নয়
    if (seen.has(k)) continue;
    seen.add(k);
    uniq.push(it);
  }
  const pages = (
    await Promise.all(
      uniq.slice(0, maxPages).map(async (it) => {
        if (isGNews(it.url)) {
          const real = await resolveGNews(it.url);
          if (!real) return { ...it, text: "", pagePublished: 0 };
          it.url = real; // শিরোনামের তালিকা ও সংরক্ষিত সূত্রেও আসল লিংক যাবে
        }
        const info = await pageInfo(it.url);
        return { ...it, text: info.text, pagePublished: info.published };
      })
    )
  ).filter((p) => p.text);
  const independence = nrIndependence(all, pages);
  return { headlines: all, pages, outlets: independence.outlets, independence };
}

function evidenceBlock(ev, extraText = "") {
  const h = ev.headlines.map((s) => `[${s.n}] ${s.name || "?"}: ${s.title}`).join("\n");
  const p = ev.pages.map((s) => `[${s.n}] ${s.name || "সূত্র"} — ${s.title}\n${s.text}`).join("\n\n");
  return (
    `সংবাদমাধ্যমের শিরোনাম (প্রতিটির নম্বর আছে):\n${h || "নেই"}\n\n` +
    `পেজ থেকে পড়া লেখা:\n${p || "পাওয়া যায়নি"}` +
    (extraText ? `\n\nঅ্যাডমিনের দেওয়া তথ্য:\n${extraText}` : "")
  );
}

// ধাপ ১: শিরোনাম + বিভাগ + বিস্তারিত + ছবির বর্ণনা
async function writeDraft(env, source, categories) {
  const prompt =
    `তুমি একজন অভিজ্ঞ বাংলা নিউজ সম্পাদক। নিচের সূত্র-তথ্য থেকে একটি খবরের খসড়া লেখো।\n` +
    `কঠোর নিয়ম:\n` +
    `- শুধু সূত্রে থাকা তথ্য ব্যবহার করো। নিজে থেকে কোনো নাম, সংখ্যা, তারিখ বা উক্তি যোগ করবে না।\n` +
    `- নিরপেক্ষ ভাষা; শিরোনাম ক্লিকবেইট নয়, ১২০ অক্ষরের মধ্যে।\n` +
    `- বিভাগ (category) এই তালিকা থেকে ঠিক একটি: ${categories.join(", ")}\n` +
    `- body: ৩ থেকে ৬ অনুচ্ছেদ, অনুচ্ছেদের মাঝে ফাঁকা লাইন।\n` +
    `- imagePrompt: ইংরেজিতে, প্রতীকী দৃশ্যের বর্ণনা; ছবিতে কোনো লেখা বা বাস্তব ব্যক্তির মুখ থাকবে না।\n` +
    `শুধু এই JSON দাও: {"title":"","category":"","body":"","imagePrompt":""}\n\n` +
    `সূত্র-তথ্য:\n${source}`;
  const draft = await aiJSON(env, prompt, { temperature: 0.3 });
  if (!categories.includes(draft.category)) draft.category = categories[categories.length - 1];
  return {
    title: String(draft.title || "").trim(),
    category: draft.category,
    body: String(draft.body || "").trim(),
    imagePrompt: String(draft.imagePrompt || "").trim(),
  };
}

// ধাপ ২: খসড়ার দাবিগুলো অ্যাডমিনের দেওয়া সূত্র-তথ্যের সাথে মেলানো (ওয়েব সার্চ নয়)
async function factCheck(env, draft, source) {
  const prompt =
    `তুমি একজন ফ্যাক্ট-চেকার। নিচের খসড়ার প্রতিটি মূল দাবি শুধু "সূত্র-তথ্য" দেখে মিলিয়ে দেখো; নিজের জানা বা অনুমান ব্যবহার করবে না।\n` +
    `শুধু এই JSON দাও (বাংলায়):\n` +
    `{"verdict":"verified|doubtful|unverified","summary":"২-৩ বাক্যে সারকথা","claims":[{"claim":"","status":"verified|doubtful|unverified","note":""}]}\n` +
    `- verified = সূত্র-তথ্যে স্পষ্ট আছে; doubtful = সূত্রের সাথে অমিল; unverified = সূত্রে এর প্রমাণ নেই।\n` +
    `- claims সর্বোচ্চ ৬টি।\n\n` +
    `খসড়া শিরোনাম: ${draft.title}\n\n${draft.body}\n\n---\nসূত্র-তথ্য:\n${String(source || "").slice(0, 9000)}`;
  const result = await aiJSON(env, prompt, { temperature: 0.1 });
  return {
    verdict: ["verified", "doubtful", "unverified"].includes(result.verdict) ? result.verdict : "unverified",
    summary: String(result.summary || ""),
    claims: Array.isArray(result.claims) ? result.claims.slice(0, 6) : [],
    sources: [],
  };
}

// ============================================================
// সাধারণ সহায়ক: তারিখ, হ্যাশ, Firebase (সার্ভিস অ্যাকাউন্ট), RSS পার্সার
// Secret FIREBASE_SA (সার্ভিস অ্যাকাউন্ট JSON) দরকার — ড্রাফট ও ব্যবহার-হিসাব রাখতে
// ============================================================

const dhakaDate = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

async function sha1(s) {
  const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 20);
}

const b64url = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

// সার্ভিস অ্যাকাউন্ট দিয়ে Firebase Realtime Database-এর অ্যাক্সেস টোকেন (রুলস পার হয়ে লিখতে পারে)
let _fbTok = null;
let _fbTokP = null;
async function fbToken(env) {
  if (_fbTok && _fbTok.exp > Date.now() + 60000) return _fbTok.value;
  if (!_fbTokP) _fbTokP = fbTokenFetch(env).finally(() => { _fbTokP = null; }); // একসাথে অনেক কল এলেও টোকেন আনা হয় একবার
  return _fbTokP;
}
async function fbTokenFetch(env) {
  if (!env.FIREBASE_SA) throw new Error("FIREBASE_SA সেট করা নেই");
  const sa = JSON.parse(env.FIREBASE_SA);
  const now = Math.floor(Date.now() / 1000);
  const enc = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned =
    enc({ alg: "RS256", typ: "JWT" }) +
    "." +
    enc({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    });
  const b64 = sa.private_key.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const bin = atob(b64);
  const der = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) der[i] = bin.charCodeAt(i);
  const key = await crypto.subtle.importKey("pkcs8", der.buffer, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "grant_type=" + encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer") + "&assertion=" + unsigned + "." + b64url(sig),
  });
  if (!res.ok) throw new Error("Firebase টোকেন পাওয়া যায়নি: " + (await res.text()).slice(0, 200));
  const j = await res.json();
  _fbTok = { value: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return _fbTok.value;
}

async function fb(env, method, path, body, query = "") {
  const t = await fbToken(env);
  const res = await fetch(`${DB}/${path}.json?${query}access_token=${t}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Firebase ${method} ${path} ${res.status}`);
  return res.json();
}

// ---------- Firebase অ্যাটমিক ট্রানজাকশন (REST: ETag + if-match) ----------
// fn(বর্তমান মান) → নতুন মান, বা undefined (বাতিল)। মাঝখানে অন্য কেউ বদলালে Firebase ৪১২ দেয়, আমরা নতুন মান পড়ে আবার চেষ্টা করি।
async function fbTxn(env, path, fn, tries = 6) {
  const tok = await fbToken(env);
  const u = `${DB}/${path}.json?access_token=${tok}`;
  for (let i = 0; i < tries; i++) {
    const g = await fetch(u, { headers: { "X-Firebase-ETag": "true" } });
    if (!g.ok) throw new Error(`Firebase GET ${path} ${g.status}`);
    const etag = g.headers.get("etag");
    if (!etag) throw new Error(`Firebase ETag পাওয়া যায়নি (${path})`);
    const cur = await g.json();
    const next = fn(cur);
    if (next === undefined) return { committed: false, value: cur };
    const p = await fetch(u, { method: "PUT", headers: { "content-type": "application/json", "if-match": etag }, body: JSON.stringify(next) });
    if (p.ok) return { committed: true, value: next };
    if (p.status !== 412) throw new Error(`Firebase PUT ${path} ${p.status}`);
  }
  throw new Error(`Firebase ট্রানজাকশন ব্যর্থ (${path}) — বারবার সংঘর্ষ`);
}

// ---------- মালিকানাসহ লক (মেয়াদ-সীমাযুক্ত) ----------
// লকের মান: { owner, at, exp }। মেয়াদ ফুরালে অন্য রান নিতে পারে; মালিক কাজ চলার সময় lockRenew দিয়ে মেয়াদ বাড়ায়।
const NR_LOCK = "newsroomState/lock";
const LOCK_TTL = 12 * 60000; // এক চেষ্টার (সর্বোচ্চ ~৮ মিনিট AI) চেয়ে বেশি; ক্র্যাশ করলে অন্তত এ সময় পর লক নিজে ছাড়ে
const newOwner = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
async function lockAcquire(env, path, owner, ttl = LOCK_TTL) {
  const now = Date.now();
  const r = await fbTxn(env, path, (c) => (c && Number(c.exp) > now ? undefined : { owner, at: now, exp: now + ttl }));
  return r.committed;
}
// আমার লক এখনো আমারই থাকলে মেয়াদ বাড়ায়; অন্য কেউ নিয়ে নিলে false (তখন কাজ থামাতে হবে)
async function lockRenew(env, path, owner, ttl = LOCK_TTL) {
  const now = Date.now();
  const r = await fbTxn(env, path, (c) => (c && c.owner === owner ? { ...c, exp: now + ttl } : undefined));
  return r.committed;
}
async function lockRelease(env, path, owner) {
  try { await fbTxn(env, path, (c) => (c && c.owner === owner ? null : undefined)); } catch (e) { /* মেয়াদ ফুরালে নিজেই ছাড়বে */ }
}

const unxml = (s) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();

// সাধারণ RSS পার্সার (title, link, pubDate)
function parseFeed(xml) {
  const items = [];
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || [];
  const pick = (blk, tag) => {
    const m = blk.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
    return m ? unxml(m[1]) : "";
  };
  for (const b of blocks) {
    const title = pick(b, "title").replace(/\s+-\s+[^-]{2,40}$/, "").trim(); // গুগল নিউজের শেষের " - সাইটের নাম" বাদ
    const link = pick(b, "link");
    const t = Date.parse(pick(b, "pubDate"));
    if (title && link) items.push({ title, link, outlet: pick(b, "source"), time: isNaN(t) ? 0 : t });
  }
  return items.sort((a, b) => b.time - a.time).slice(0, 15);
}

// ---------- দাবি-ভিত্তিক প্রমাণ (AI-এর স্কোর নয়, কোডে মেলানো) ----------
const isoDate = (ms) => (ms > 0 ? new Date(ms).toISOString().slice(0, 10) : "");
const normQ = (t) => enDigits(String(t || "")).toLowerCase().replace(/[“”"'‘’`´]/g, "").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
// AI-র দেওয়া উদ্ধৃতি সত্যিই সূত্রের লেখায় আছে কি না: হুবহু (বিরামচিহ্ন বাদে), নয়তো ৩-শব্দের গুচ্ছের ৯০% মিললে
function quoteFound(quote, hay) {
  const q = normQ(quote), h = normQ(hay);
  const w = q.split(" ").filter(Boolean);
  if (w.length < 4 || q.length < 15) return false; // খুব ছোট উদ্ধৃতি প্রমাণ নয়
  if (h.includes(q)) return true;
  const gram = (n) => { let hit = 0, tot = 0; for (let i = 0; i + n <= w.length; i++) { tot++; if (h.includes(w.slice(i, i + n).join(" "))) hit++; } return tot ? hit / tot : 0; };
  if (gram(3) >= 0.7) return true; // সামান্য বিরামচিহ্ন/বানান/শব্দ-ছাড় সহ্য
  // লম্বা উদ্ধৃতিতে: প্রায় সব শব্দ সূত্রে আছে এবং শব্দ-জোড়ার বড় অংশও মেলে (বানানো/অনুবাদ করা বাক্য এখানে আটকায়)
  if (w.length >= 8) {
    const hs = new Set(h.split(" "));
    const cov = w.filter((x) => hs.has(x)).length / w.length;
    if (cov >= 0.92 && gram(2) >= 0.6) return true;
  }
  return false;
}
// rawClaims: AI-র দেওয়া দাবি; evd: সূত্র-প্রমাণ → { claims (কোডে-যাচাই করা), coreEvent-নিরপেক্ষ grounding }
function groundClaims(rawClaims, evd, eventDate) {
  const byN = {}, pageByN = {};
  for (const h of evd.headlines) byN[h.n] = h;
  for (const p of evd.pages) pageByN[p.n] = p;
  const originOf = (evd.independence && evd.independence.originByN) || {};
  const refNames = (a) => [...new Set((Array.isArray(a) ? a : []).map((x) => parseInt(String(x).replace(/[^\d]/g, ""), 10)).filter((n) => byN[n]).map((n) => byN[n].name || byN[n].url))];
  const claims = (Array.isArray(rawClaims) ? rawClaims : []).slice(0, 8).map((c) => {
    const support = (Array.isArray(c.support) ? c.support : []).slice(0, 4).map((sp) => {
      const n = parseInt(String(sp && sp.n).replace(/[^\d]/g, ""), 10);
      const h = byN[n];
      if (!h) return null;
      const pg = pageByN[n];
      const quote = String((sp && sp.quote) || "").trim().slice(0, 300);
      return { n, name: h.name || "", url: h.url, published: isoDate((pg && pg.pagePublished) || h.published || 0), origin: originOf[n] || "", read: !!pg, quote, found: quoteFound(quote, pg ? pg.text : h.title) };
    }).filter(Boolean);
    const foundS = support.filter((x) => x.found);
    const foundOrigins = new Set(foundS.map((x) => x.origin || x.name)).size;
    const foundRead = new Set(foundS.filter((x) => x.read).map((x) => x.origin || x.name)).size;
    const aiStatus = normStatus(c.status);
    let status = aiStatus;
    // AI যা-ই বলুক: পুরো লেখায় উদ্ধৃতি না মিললে "যাচাইকৃত" নয়
    if (status === "verified" && foundRead < 1) status = foundOrigins >= 1 ? "partially_verified" : "unverified";
    else if (status === "partially_verified" && foundOrigins < 1) status = "unverified";
    return {
      claim: String(c.claim || ""), core: c.core === true, status, aiStatus, downgraded: status !== aiStatus,
      evidence: String(c.evidence || ""), support, foundOrigins, foundRead,
      supportedBy: [...new Set(foundS.map((x) => x.name || x.url))],
      links: foundS.slice(0, 4).map((x) => ({ name: x.name, title: byN[x.n].title, url: x.url })),
      contradictedBy: refNames(c.contradictedBy),
    };
  });
  if (claims.length && !claims.some((c) => c.core)) claims[0].core = true; // AI চিহ্নিত না করলে প্রথমটিই মূল
  const core = claims.filter((c) => c.core);
  const coreGrounded = core.length > 0 && core.every((c) => c.foundRead >= 1);
  const dates = core.flatMap((c) => c.support.filter((x) => x.found && x.published).map((x) => Date.parse(x.published))).filter((t) => t > 0);
  const newest = dates.length ? Math.max(...dates) : 0;
  const notes = [];
  if (eventDate) {
    const ev = Date.parse(eventDate);
    if (ev > 0 && dates.length && Math.max(...dates) < ev - DAY) notes.push("সমর্থক সূত্রগুলোর প্রকাশের তারিখ ঘটনার তারিখের আগে — মিলিয়ে দেখুন");
  }
  const downN = claims.filter((c) => c.downgraded && c.aiStatus === "verified").length;
  if (downN) notes.push(`AI ${downN}টি দাবিকে "যাচাইকৃত" বললেও সূত্রের লেখায় তার উদ্ধৃতি মেলেনি — অবস্থা নামানো হয়েছে`);
  return {
    claims,
    grounding: { coreCount: core.length, coreGrounded, staleSources: newest > 0 && Date.now() - newest > 14 * DAY, newestSource: isoDate(newest), downgraded: claims.filter((c) => c.downgraded).length, notes },
  };
}

const V_STATUS = ["verified", "partially_verified", "unverified", "false_misleading"];
const normStatus = (s) => (V_STATUS.includes(s) ? s : "unverified");
const strArr = (a) => (Array.isArray(a) ? a.map((x) => String(x)).filter(Boolean).slice(0, 8) : []);
const makeSlug = (s, id) =>
  (String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "news") + "-" + id.slice(-5);

// লেখার মতো যথেষ্ট প্রমাণ আছে কি না
// independentSources এখন কোডে গোনা স্বাধীন মূল-উৎস (একই outlet/সংবাদ-সংস্থার কপি একটি); enough-এ আলাদা মূল-উৎসের পুরো লেখা পড়ার শর্ত আছে
// min = ন্যূনতম স্বাধীন মূল-উৎস (ম্যানুয়ালে REPORT_MIN_SOURCES, ডিফল্ট ১)
const reportMin = (env) => ([1, 2, 3].includes(Number(env.REPORT_MIN_SOURCES)) ? Number(env.REPORT_MIN_SOURCES) : 1);
const hasEnoughEvidence = (v, min = 2) =>
  v.enough && (v.verdict === "verified" || v.verdict === "partially_verified") && (v.primarySource || v.independentSources >= min);

const reviewReason = (v) =>
  v.verdict === "false_misleading"
    ? "সম্ভাব্য ভুল বা বিভ্রান্তিকর খবর — সাবধানে দেখুন"
    : v.conflicts.length
    ? "সূত্রগুলোর মধ্যে পরস্পরবিরোধী তথ্য আছে"
    : v.aiVerdict && v.aiVerdict !== v.verdict
    ? "AI যাচাইকৃত/আংশিক বললেও মূল দাবির উদ্ধৃতি সূত্রের লেখায় মেলেনি — প্রমাণ অপর্যাপ্ত, লেখা রাখা হয়নি"
    : "যাচাইয়ের প্রমাণ অপর্যাপ্ত — লেখা তৈরি করা হয়নি";

// ============================================================
// টাইটেল থেকে গবেষণা-রিপোর্ট (/api/ai/report)
// অ্যাডমিন একটি শিরোনাম/বিষয় দেয় (সাথে চাইলে লিংক/তথ্য: input.url, input.text) → Worker গুগল-নিউজে সূত্র খুঁজে AI মাত্র ১ বার ডাকে (সার্চ-টুল ছাড়া):
// তথ্য সংগ্রহ + দাবি যাচাই + রিপোর্ট + আরও ভালো শিরোনামের বিকল্প + সংবাদের খসড়া।
// ফল `drafts`-এ যায় (reviewStatus = pending_review / review_required) — অ্যাডমিন অনুমোদন ছাড়া কিছু প্রকাশ হয় না।
// অযথা Gemini কল এড়াতে:
//   • একই বিষয় ২৪ ঘণ্টার মধ্যে আবার দিলে আগের রিপোর্টই খোলে (নতুন কল নয়; force:true দিলে নতুন)
//   • দৈনিক সীমা REPORT_LIMIT (ডিফল্ট ৩০)
//   • সময়সীমা REPORT_TIMEOUT_MIN মিনিট (ডিফল্ট ১০) — এর মধ্যে না হলে বাতিল
// ============================================================

const normTopic = (s) =>
  String(s || "").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

const cleanTitles = (a) =>
  (Array.isArray(a) ? a : [])
    .map((o) => (typeof o === "string" ? { title: o, why: "" } : { title: String((o && o.title) || ""), why: String((o && o.why) || "") }))
    .map((o) => ({ title: o.title.trim().slice(0, 150), why: o.why.trim().slice(0, 200) }))
    .filter((o) => o.title)
    .slice(0, 5);

async function researchReport(env, topic, categories, preferred, signal, evd, extraText, aiOpts = {}) {
  const socialRule = aiOpts.social5 ? "socialPost ৪-৫ লাইনের (প্রতিটি লাইন আলাদা, শেষ লাইনে ২-৩টি হ্যাশট্যাগ), মোট ৪০০ অক্ষরের মধ্যে, শুধু যাচাইকৃত তথ্য" : "socialPost ২৬০ অক্ষরের মধ্যে";
  const intlRule = aiOpts.intl ? " আন্তর্জাতিক সংবাদ: ঘটনা কবে ঘটেছে তা eventDate-এ দাও (YYYY-MM-DD; সূত্রে না থাকলে \"\"); ঘটনার তারিখ ও সূত্রের প্রকাশের তারিখ আলাদা হলে লেখায় স্পষ্ট করে বলো। content-এ একটি অনুচ্ছেদে ঘটনার প্রয়োজনীয় প্রেক্ষাপট ও ব্যাখ্যা দাও (সূত্রে থাকা তথ্য থেকেই)। বিদেশি সংবাদমাধ্যমের লেখা অনুবাদ বা কপি নয়।" : "";
  const singleRule = aiOpts.singleOk ? "- একটিমাত্র সূত্রের পুরো লেখা থাকলেও enough: true দিতে পারো, যদি মূল দাবিগুলো সেই সূত্রের লেখায় স্পষ্ট থাকে; তখন verdict সর্বোচ্চ partially_verified দাও, সূত্রের বাইরে কোনো তথ্য যোগ করবে না এবং যা সূত্র নিজে 'দাবি' বা 'জানিয়েছে' বলে — লেখায় সেভাবেই আরোপ করো (সূত্রের নাম content-এ নয়, আমরা নিচে আলাদা যোগ করব)।\n" : "";
  const noSrcRule = aiOpts.social5 ? "content-এর ভেতরে কোনো তথ্যসূত্র, উৎস-তালিকা, লিংক, [১]-জাতীয় চিহ্ন বা 'সূত্র:' লাইন লিখবে না (সূত্র শুধু claims-এ থাকবে)।" : "";
  const prompt =
    `আজকের তারিখ: ${dhakaDate()}। তুমি একজন কঠোর ফ্যাক্ট-চেকার এবং অভিজ্ঞ পেশাদার বাংলা সংবাদ-সম্পাদক।\n` +
    `অ্যাডমিন এই শিরোনাম/বিষয়ে একটি যাচাই-করা সংবাদ চান:\n"${topic}"\n` +
    `শিরোনামটাকে সত্য ধরে নেবে না — শিরোনামের নিজস্ব দাবিও নিচের সূত্র-তথ্যের সাথে মিলিয়ে দেখো।\n\n` +
    `কাজ (একবারেই): সূত্র-তথ্য থেকে মূল দাবিগুলো মিলিয়ে দেখো, তারপর রিপোর্ট ও পেশাদার সংবাদ লেখো। শুধু এই সূত্র-তথ্য ব্যবহার করবে; নিজের জানা বা অনুমান থেকে নির্দিষ্ট কোনো তথ্য যোগ করবে না।\n\n` +
    `${evidenceBlock(evd, extraText)}\n\n` +
    `যাচাইয়ের নিয়ম:\n` +
    `- প্রমাণ ছাড়া কোনো দাবিকে verified বলবে না। নিজের আত্মবিশ্বাস বা স্কোরকে প্রমাণ ধরবে না।\n` +
    `- একই মূল সূত্র/সংবাদ সংস্থা থেকে নেওয়া একাধিক খবরকে একটি উৎস গণনা করো (স্বাধীন নয়)।\n` +
    `- কোনো উৎস বিরোধিতা করলে conflicts-এ লেখো। যা নিশ্চিত নয় তা uncertainties-এ লেখো।\n` +
    `- primarySource সবসময় false। enough: true শুধু তখনই, যখন লেখার মতো যথেষ্ট প্রমাণ আছে।\n` + singleRule +
    `- claims সর্বোচ্চ ৮টি; মূল ঘটনার ১-৩টি দাবিতে core:true দাও। প্রতিটি দাবির support-এ { "n": সূত্রের নম্বর (উপরের [ ]-এর ভেতরের), "quote": ওই সূত্রের "পেজ থেকে পড়া লেখা"/শিরোনাম থেকে হুবহু কপি-পেস্ট করা ১০-২০ শব্দের একটি অবিচ্ছিন্ন অংশ — শব্দ বদলাবে না, ছোট করবে না, সংখ্যা/নাম যেমন আছে তেমন } দাও — অনুবাদ বা সারাংশ নয়, সূত্রের নিজের ভাষায়। হুবহু উদ্ধৃতি দিতে না পারলে দাবিটি verified বলবে না। কোড এই উদ্ধৃতি সূত্রের লেখার সাথে মিলিয়ে দেখবে; না মিললে দাবির অবস্থা নামিয়ে দেওয়া হবে। contradictedBy-তে শুধু বিরোধী সূত্রের নম্বর দাও। coreEvent-এ মূল ঘটনা (কী, কে, কোথায়, কবে) সংক্ষেপে দাও।\n` +
    `- report.summary ৩-৪ বাক্য; keyFindings ৩-৮টি যাচাই-করা পয়েন্ট; background সংক্ষিপ্ত প্রেক্ষাপট; unclear = যা এখনো স্পষ্ট নয়।\n` +
    `- titleOptions: ৩-৫টি পেশাদার শিরোনাম (প্রতিটি ১২০ অক্ষরের মধ্যে, তথ্যভিত্তিক, ক্লিকবেইট নয়); why-তে এক বাক্যে কেন ভালো। title হবে এদের মধ্যে সেরাটি।\n\n` +
    `সংবাদ লেখার নিয়ম (content — enough সত্য হলে; মিথ্যা হলে content "" রাখো):\n` +
    `- সাধারণ বাংলা অনুচ্ছেদ; মার্কডাউন, তারকাচিহ্ন বা বুলেট নয়; অনুচ্ছেদের মাঝে একটি ফাঁকা লাইন।\n` +
    `- লেখা চারটির বেশি অনুচ্ছেদের হলে ২-৩টি ছোট উপশিরোনাম দাও: প্রতিটি আলাদা লাইনে, ১০ শব্দের মধ্যে, শেষে দাঁড়ি (।) ছাড়া; শুধু বিষয় বোঝাবে — কোনো নতুন সংখ্যা, নাম বা দাবি নয়।\n` +
    `- কাঠামো: (১) ভূমিকা, ৩-৪ বাক্য — বড় প্রেক্ষাপট বা পাঠকের চেনা দৃশ্য দিয়ে শুরু করে শেষ বাক্যে মূল খবরে আসো। এই ভূমিকায় শুধু সর্বজনবিদিত সাধারণ প্রেক্ষাপট-বাক্য চলবে; সূত্রে নেই এমন কোনো নির্দিষ্ট সংখ্যা, তারিখ, নাম বা উদ্ধৃতি নয়। (২) তারপর একটি আলাদা লাইনে শুধু: বিস্তারিত (৩) এরপর ৩-৫ অনুচ্ছেদ: ঘটনার বিবরণ, যাচাই-করা গুরুত্বপূর্ণ তথ্য, প্রয়োজনীয় প্রেক্ষাপট ও বিশ্লেষণ — সবই সূত্র-তথ্য থেকে। (৪) শেষ অনুচ্ছেদ \"তথ্যের সীমাবদ্ধতা:\" দিয়ে শুরু — যা এখনো নিশ্চিত নয়।\n` +
    `- ভাষা: প্রমিত, সংযত, পেশাদার; নিরপেক্ষ; ক্লিকবেইট বা আবেগী অতিরঞ্জন নয়। partially_verified তথ্য \"এখনো পুরোপুরি নিশ্চিত নয়\" বলে স্পষ্ট করো।\n` +
    `- কোনো সংবাদমাধ্যমের শিরোনাম, বাক্য বা কাঠামো নকল করবে না; শুধু শব্দ বদলানোও চলবে না। সম্পূর্ণ নিজস্ব ভাষায় লেখো।\n` +
    `- শৈলীর উদাহরণ (শুধু ভাষা ও কাঠামো দেখার জন্য; এর কোনো বাক্য বা তথ্য ব্যবহার করবে না): \"সময়ের সঙ্গে পৃথিবীতে দেখা দিয়েছে নানা ধরনের সংক্রামক রোগ। কোনোটি সীমিত অঞ্চলে প্রাণঘাতী প্রাদুর্ভাব সৃষ্টি করেছে, আবার কোনোটি ছড়িয়ে পড়েছে সারা বিশ্বে। কয়েক বছর আগেই করোনাভাইরাসের মহামারি দেখেছে পৃথিবী, যার প্রভাব পড়েছিল কোটি কোটি মানুষের জীবনে। এবার আলোচনায় ইবোলা ভাইরাস।\"\n\n` +
    `অন্যান্য ফিল্ড:\n` +
    `- category: ${preferred ? `অ্যাডমিন "${preferred}" বেছেছেন, সেটাই দাও` : "এই তালিকা থেকে ঠিক একটি"} (তালিকা: ${categories.join(", ")})\n` +
    `- summary ২০০ অক্ষরের মধ্যে; seoTitle ৬০ অক্ষরের মধ্যে; metaDescription ১৫৫ অক্ষরের মধ্যে; keywords ৫-৮টি; slug ইংরেজি ছোট হাতের অক্ষর ও হাইফেনে।\n` +
    `- imagePrompt ইংরেজিতে, প্রতীকী দৃশ্য; ছবিতে লেখা বা বাস্তব ব্যক্তির মুখ নয়। ${socialRule}। ${noSrcRule}${intlRule}\n\n` +
    `শুধু এই JSON দাও (বাংলায়; JSON-এর বাইরে কিছু নয়):\n` +
    `{"isOld":false,"eventDate":"","verdict":"verified|partially_verified|unverified|false_misleading","enough":false,"primarySource":false,"independentSources":0,` +
    `"coreEvent":{"what":"","who":"","where":"","when":""},` +
    `"claims":[{"claim":"","core":false,"status":"verified|partially_verified|unverified|false_misleading","evidence":"","support":[{"n":1,"quote":""}],"contradictedBy":[]}],` +
    `"conflicts":[""],"uncertainties":[""],"sharedOriginNote":"",` +
    `"report":{"summary":"","keyFindings":[""],"background":"","unclear":[""]},` +
    `"titleOptions":[{"title":"","why":""}],` +
    `"title":"","summary":"","content":"","category":"","seoTitle":"","metaDescription":"","keywords":[""],"slug":"","imagePrompt":"","socialPost":""}`;

  const readN = new Set(evd.pages.map((p) => p.n));
  const pubN = {};
  for (const p of evd.pages) pubN[p.n] = p.pagePublished || 0;
  const oN = (evd.independence && evd.independence.originByN) || {};
  // প্রতিটি সূত্রের পরিচয়: নম্বর, প্রকাশের তারিখ, পড়া হয়েছে কি না, মূল-উৎস (কে কার কপি)
  const sources = evd.headlines
    .map((x) => ({ n: x.n, name: x.name || "", title: `${x.name || ""}: ${x.title}`, url: x.url, read: readN.has(x.n), published: isoDate(pubN[x.n] || x.published || 0), origin: oN[x.n] || "" }))
    .slice(0, 12);

  let r;
  try {
    r = await aiJSON(env, prompt, { temperature: 0.25, signal, prefer: aiOpts.prefer });
  } catch (e) {
    if (e && (e.quota || e.name === "TimeoutError" || e.name === "AbortError")) throw e;
    r = { uncertainties: ["AI-এর উত্তর পড়া যায়নি, আবার চেষ্টা করুন"] };
  }
  const rep = r.report || {};
  const eventDate = /^\d{4}-\d{2}-\d{2}$/.test(String(r.eventDate || "").trim()) ? String(r.eventDate).trim() : "";
  const { claims, grounding } = groundClaims(r.claims, evd, eventDate);
  // AI-র রায় কোড-যাচাইয়ের ঊর্ধ্বে নয়: মূল দাবি সূত্রের লেখায় না মিললে "verified" থাকে না
  let verdict = normStatus(r.verdict);
  const anyCore = claims.some((c) => c.core && c.foundOrigins >= 1);
  if (verdict === "verified" && !grounding.coreGrounded) verdict = anyCore ? "partially_verified" : "unverified";
  else if (verdict === "partially_verified" && !anyCore) verdict = "unverified";
  // সত্যনিষ্ঠ লেবেল: একটিমাত্র মূল-উৎস হলে "verified" নয় — "partially_verified" (একক-সূত্রভিত্তিক)
  if (verdict === "verified" && ((evd.independence && evd.independence.origins) || 0) < 2) verdict = "partially_verified";
  const ce = r.coreEvent || {};
  return {
    verdict,
    aiVerdict: normStatus(r.verdict),
    coreEvent: { what: String(ce.what || "").slice(0, 200), who: String(ce.who || "").slice(0, 160), where: String(ce.where || "").slice(0, 120), when: String(ce.when || eventDate || "").slice(0, 40) },
    grounding,
    enough: r.enough === true && (
      ((evd.independence && evd.independence.readOrigins) || 0) >= 2 || // দুটি আলাদা মূল-উৎসের পুরো লেখা পড়া (একই সংস্থার দুই কপি নয়)
      (aiOpts.singleOk === true && ((evd.independence && evd.independence.readOrigins) || 0) >= 1) || // একক-সূত্র মোড: যেকোনো একটি সূত্রের পুরো লেখা পড়া গেলেই
      String(extraText || "").length >= 400 ||
      // নিউজরুমে trustedOne চালু থাকলে বড়/নির্ভরযোগ্য মাধ্যমের ১টি পুরো পেজই যথেষ্ট (outlet-নাম/লিংক দিয়ে মেলানো, শিরোনামের লেখা দিয়ে নয়)
      (aiOpts.trustedOne === true && evd.pages.some((pg) => nrIsTrusted(pg)))
    ),
    primarySource: false,
    // কোডে গোনা স্বাধীন মূল-উৎস; AI শুধু কমাতে পারে (বাড়াতে নয়)
    independentSources: (() => {
      const code = (evd.independence && evd.independence.origins) || 0;
      const ai = Number(r.independentSources) || 0;
      return ai > 0 ? Math.min(code, ai) : code;
    })(),
    independence: evd.independence || null,
    claims,
    conflicts: strArr(r.conflicts),
    uncertainties: strArr(r.uncertainties),
    sharedOriginNote: [evd.independence && evd.independence.sharedNote, String(r.sharedOriginNote || "")].filter(Boolean).join(" | "),
    report: {
      summary: String(rep.summary || "").trim().slice(0, 900),
      keyFindings: strArr(rep.keyFindings),
      background: String(rep.background || "").trim().slice(0, 1500),
      unclear: strArr(rep.unclear),
    },
    titleOptions: cleanTitles(r.titleOptions),
    title: String(r.title || "").trim().slice(0, 180),
    summary: String(r.summary || rep.summary || "").trim().slice(0, 300),
    content: String(r.content || "").trim(),
    category: categories.includes(preferred) ? preferred : categories.includes(r.category) ? r.category : categories[categories.length - 1],
    seoTitle: String(r.seoTitle || "").trim().slice(0, 70),
    metaDescription: String(r.metaDescription || "").trim().slice(0, 170),
    keywords: strArr(r.keywords),
    slug: String(r.slug || ""),
    eventDate: /^\d{4}-\d{2}-\d{2}$/.test(String(r.eventDate || "").trim()) ? String(r.eventDate).trim() : "",
    imagePrompt: String(r.imagePrompt || "").trim(),
    socialPost: String(r.socialPost || "").trim().slice(0, aiOpts.social5 ? 500 : 300),
    sources,
  };
}

// বিষয় থেকে ছোট খোঁজ-শব্দ বানিয়ে Google News (বাংলা + ইংরেজি) ও Bing News RSS থেকে সূত্র আনা
const realNewsUrl = (l) => {
  try {
    const u = new URL(l);
    if (/(^|\.)bing\.com$/.test(u.hostname) && u.searchParams.get("url")) return u.searchParams.get("url");
  } catch (e) { /* যেমন আছে */ }
  return l;
};

async function findNews(topic) {
  const clean = String(topic).replace(/[!?।,:;"“”‘’()\[\]|]/g, " ").replace(/\s+/g, " ").trim();
  const words = clean.split(" ").filter((w) => w.length > 1);
  const latin = (clean.match(/[A-Za-z][A-Za-z0-9.\-]*(?:\s+[A-Za-z0-9.\-]+){0,3}/g) || []).sort((a, b) => b.length - a.length)[0] || "";
  const queries = [...new Set([latin.trim(), words.slice(0, 6).join(" "), words.slice(0, 3).join(" ")].filter((q) => q && q.length >= 4))].slice(0, 3);
  const out = [];
  const seen = new Set();
  for (const q of queries) {
    const e = encodeURIComponent(q);
    const urls = [
      `https://news.google.com/rss/search?q=${e}&hl=bn&gl=BD&ceid=BD:bn`,
      `https://news.google.com/rss/search?q=${e}&hl=en&gl=BD&ceid=BD:en`,
      `https://www.bing.com/news/search?q=${e}&format=rss`,
    ];
    const lists = await Promise.all(
      urls.map(async (u) => {
        try {
          const r = await fetch(u, { headers: { "user-agent": "Mozilla/5.0 ARNewsBot" }, signal: AbortSignal.timeout(8000) });
          return r.ok ? parseFeed(await r.text()) : [];
        } catch (err) {
          return [];
        }
      })
    );
    for (const it of lists.flat()) {
      const url = realNewsUrl(it.link);
      if (seen.has(url)) continue;
      seen.add(url);
      let name = it.outlet || "";
      if (!name) { try { name = new URL(url).hostname.replace(/^www\./, ""); } catch (err) { /* খালি */ } }
      out.push({ name, title: it.title, url, published: it.time || 0 });
    }
    if (out.length >= 8) break;
  }
  return out;
}

// ---------- দৈনিক রিপোর্ট-কোটা: অ্যাটমিক রিজার্ভেশন ----------
// আগে "সীমা দেখা" (সাধারণ GET) আর "গণনা বাড়ানো" (কয়েক মিনিট পরে, AI-র কাজ শেষে) আলাদা ছিল — একসাথে দুই অনুরোধ এলে দুটোই পাস করে সীমা পেরোতে পারত।
// এখন কাজ শুরুর আগেই একটি ট্রানজাকশনে "চলমান" স্লট (মেয়াদসহ, অনন্য owner-আইডি) নেওয়া হয়; সফল হলে সেটাই গণনায় রূপান্তর, ব্যর্থ হলে ছেড়ে দেওয়া হয়; ক্র্যাশ করলে মেয়াদ ফুরালে নিজে মুক্ত।
async function reportReserve(env, date, cap, owner, ttl) {
  const now = Date.now();
  const r = await fbTxn(env, "reportState", (c) => {
    const cur = c && c.date === date ? c : { date, count: 0 };
    const pend = {};
    for (const [k, exp] of Object.entries(cur.pending || {})) if (Number(exp) > now) pend[k] = Number(exp); // মেয়াদ-ফুরানো বাদ
    if (Number(cur.count || 0) + Object.keys(pend).length >= cap) return undefined; // সীমা পূর্ণ (চলমানসহ)
    pend[owner] = now + ttl;
    return { date, count: Number(cur.count || 0), pending: pend };
  });
  return r.committed;
}
async function reportSettle(env, date, owner, success) {
  await fbTxn(env, "reportState", (c) => {
    if (!c || c.date !== date) return undefined; // দিন বদলে গেছে — নতুন দিনের গণনায় হাত দিই না
    const pend = { ...(c.pending || {}) };
    delete pend[owner];
    return { date, count: Number(c.count || 0) + (success ? 1 : 0), pending: pend };
  });
}

async function createReport(env, topic, input) {
  const key = "r" + (await sha1(normTopic(topic)));
  const lockPath = `newsroomState/reportLocks/${key}`;
  const owner = newOwner();
  const ttl = (Number(env.REPORT_TIMEOUT_MIN || 10) + 2) * 60000;
  if (!(await lockAcquire(env, lockPath, owner, ttl))) {
    throw new Error("এই বিষয়ে রিপোর্ট এখনই তৈরি হচ্ছে — কিছুক্ষণ পর আবার চাপলে তৈরি রিপোর্টটি খুলবে");
  }
  try {
    return await createReportCore(env, topic, input);
  } finally {
    await lockRelease(env, lockPath, owner);
  }
}

async function createReportCore(env, topic, input) {
  const categories = env.CATEGORIES
    ? String(env.CATEGORIES).split(",").map((s) => s.trim()).filter(Boolean)
    : DEFAULT_CATEGORIES;
  const preferred = String(input.category || "").trim();
  const key = "r" + (await sha1(normTopic(topic)));

  // ১) আগে করা রিপোর্ট থাকলে Gemini ডাকা হয় না
  if (!input.force) {
    const hit = await fb(env, "GET", `reportCache/${key}`);
    if (hit && hit.draftId && Date.now() - Number(hit.at || 0) < 24 * 3600 * 1000) {
      const still = await fb(env, "GET", `drafts/${hit.draftId}/createdAt`);
      if (still) return { draftId: hit.draftId, cached: true };
    }
  }

  // ২) দৈনিক সীমা — অ্যাটমিকভাবে স্লট রিজার্ভ (দেখা ও বাড়ানো একই ট্রানজাকশনে)
  const today = dhakaDate();
  const cap = Number(env.REPORT_LIMIT || 30);
  const mins = Number(env.REPORT_TIMEOUT_MIN || 10);
  const quotaOwner = newOwner();
  if (!(await reportReserve(env, today, cap, quotaOwner, (mins + 2) * 60000))) throw new Error(`আজকের রিপোর্টের সীমা (${cap}টি) শেষ — কাল আবার চেষ্টা করুন`);
  let saved = false;
  try {
  // ৩) একবারই Gemini, সর্বোচ্চ REPORT_TIMEOUT_MIN মিনিট

  // সূত্র: গুগল-নিউজে বিষয়টি খুঁজে পাওয়া সংবাদ + অ্যাডমিনের পেস্ট করা লেখা/লিংক
  let extraText = String(input.text || "").trim().slice(0, 9000);
  if (input.url) {
    try { extraText += "\n" + (await textFromUrl(String(input.url).trim())); } catch (e) { if (e && e.blocked) throw e; /* অন্য কারণে লিংক না খুললে বাদ */ }
  }
  extraText = extraText.trim().slice(0, 12000);
  const found = await findNews(topic);
  const evd = await gatherEvidence(found, 4);
  if (evd.headlines.length < (reportMin(env) === 1 ? 1 : 2) && extraText.length < 200) {
    throw new Error(`এই বিষয়ে যথেষ্ট সূত্র পাওয়া যায়নি (খুঁজে পাওয়া: ${evd.headlines.length}টি) — নিউজের লিংক বা তথ্য সাথে দিন`);
  }

  let v;
  try {
    v = await researchReport(env, topic, categories, preferred, AbortSignal.timeout(mins * 60000), evd, extraText, { singleOk: reportMin(env) === 1 });
  } catch (e) {
    if (e && (e.name === "TimeoutError" || e.name === "AbortError")) {
      throw new Error(`নির্ধারিত সময় (${mins} মিনিট) শেষ হয়ে গেছে — আবার চেষ্টা করুন`);
    }
    throw e;
  }

  // ৪) ড্রাফট সংরক্ষণ (অ্যাডমিন রিভিউয়ের জন্য)
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const enough = hasEnoughEvidence(v, reportMin(env)) && v.content;
  if (enough) v.content = withSourceLine(v.content, v); // লেখার নিচে সূত্রের নাম
  const base = {
    topic,
    sources: v.sources,
    needSources: reportMin(env),
    independence: v.independence || null,
    coreEvent: v.coreEvent || null,
    grounding: v.grounding || null,
    claims: v.claims,
    verificationStatus: v.verdict,
    independentSources: v.independentSources,
    primarySource: v.primarySource,
    uncertainties: v.uncertainties,
    warnings: [...v.conflicts, ...(v.sharedOriginNote ? [v.sharedOriginNote] : []), ...((v.grounding && v.grounding.notes) || [])],
    report: v.report,
    titleOptions: v.titleOptions,
    imagePrompt: v.imagePrompt,
    socialPost: v.socialPost,
    auto: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  const doc = enough
    ? {
        ...base,
        title: v.title || topic,
        summary: v.summary,
        content: v.content,
        category: v.category,
        seoTitle: v.seoTitle,
        metaDescription: v.metaDescription,
        keywords: v.keywords,
        slug: makeSlug(v.slug, id),
        reviewStatus: "pending_review",
      }
    : {
        ...base,
        // লেখা ফেলে না দিয়ে রাখি (অ্যাডমিন নিজে সূত্র মিলিয়ে সম্পাদনা/প্রকাশ করতে পারেন); অবস্থা "রিভিউ প্রয়োজন"
        title: v.title || topic,
        summary: v.summary,
        content: v.content ? withSourceLine(v.content, v) : "",
        category: v.category,
        seoTitle: v.seoTitle,
        metaDescription: v.metaDescription,
        keywords: v.keywords,
        slug: makeSlug(v.slug, id),
        reviewStatus: "review_required",
        reviewNote: reviewReason(v),
      };
  await fb(env, "PUT", `drafts/${id}`, doc);
  await fb(env, "PUT", `reportCache/${key}`, { draftId: id, at: Date.now() });
  saved = true; // নিচের finally-তে রিজার্ভেশন গণনায় রূপ নেয়
  return { draftId: id, cached: false, verdict: v.verdict, enough: !!enough, titleOptions: v.titleOptions.length };
  } finally {
    // সফল হলে গণনা +১, ব্যর্থ হলে স্লট ছেড়ে দেওয়া। এটি ব্যর্থ হলে মেয়াদ ফুরালে রিজার্ভেশন নিজেই মুক্ত হয়
    await reportSettle(env, today, quotaOwner, saved).catch((e) => console.log("reportSettle:", e && e.message));
  }
}

// ---------- CORS: অ্যাডমিন প্যানেল আলাদা ঠিকানায় (GitHub Pages) থাকলে সেখান থেকে API ডাকার অনুমতি ----------
// base64 ছবির প্রথম বাইট দেখে আসল ছবি কি না যাচাই (JPEG/PNG/GIF/WebP)
const isImageB64 = (b64) => /^(\/9j\/|iVBORw0KGgo|R0lGOD|UklGR)/.test(String(b64).slice(0, 16));

// ============================================================
// বিজ্ঞাপনদাতাদের জন্য (লগইন লাগে না) — কী/ব্যক্তিগত তথ্য ব্রাউজারে নয়, শুধু এখানে
//   POST /api/ad/upload  { image: base64|dataURL }  → { url }       (ImgBB কী এখন Worker-এর secret; ব্রাউজারে নেই)
//   POST /api/ad/track   { q: ইমেইল বা ফোন }        → { ads:[...] }  (শুধু নিরাপদ ক্ষেত্র; TrxID মাস্ক করা)
// দুটোই কঠোর রেট-লিমিটেড। advertisements নোড এখন শুধু অ্যাডমিন পড়তে পারে (Rules) — তাই ট্র্যাকিং এখান দিয়ে।
// ============================================================
async function handleAd(request, env, url) {
  if (request.method !== "POST") return jsonRes({ error: "POST ব্যবহার করুন" }, 405);
  const isUpload = url.pathname === "/api/ad/upload";
  const isTrack = url.pathname === "/api/ad/track";
  if (!isUpload && !isTrack) return jsonRes({ error: "পাওয়া যায়নি" }, 404);
  const rl = isUpload ? await rateLimit(env, request, "ad-up", 6, 600) : await rateLimit(env, request, "ad-track", 20, 600);
  if (rl) return rl;
  let input;
  try { input = await readJson(request, isUpload ? 9000000 : 2048); }
  catch (e) { return jsonRes({ error: safeMsg(e) }, e.status || 400); }

  try {
    if (isUpload) {
      if (!env.IMGBB_API_KEY) return jsonRes({ error: "ছবি আপলোড সাময়িকভাবে বন্ধ" }, 503);
      const img = String(input.image || "").replace(/^data:[^,]+,/, "").replace(/\s+/g, "");
      if (img.length < 100) return jsonRes({ error: "ছবি পাওয়া যায়নি" }, 400);
      if (img.length > 8000000) return jsonRes({ error: "ছবি খুব বড় (সর্বোচ্চ ৫ MB)" }, 413);
      if (!isImageB64(img)) return jsonRes({ error: "শুধু JPG/PNG/WebP/GIF ছবি চলবে" }, 400);
      const fd = new FormData();
      fd.append("image", img);
      const up = await fetch("https://api.imgbb.com/1/upload?key=" + env.IMGBB_API_KEY, { method: "POST", body: fd, signal: AbortSignal.timeout(25000) });
      const uj = await up.json().catch(() => null);
      if (!uj || !uj.success || !uj.data || !/^https:\/\//.test(String(uj.data.url || ""))) return jsonRes({ error: "ছবি আপলোড করা যায়নি" }, 502);
      return jsonRes({ url: String(uj.data.url) });
    }
    // track
    const q = String(input.q || "").trim().slice(0, 120);
    const isEmail = /^[^\s@]{1,64}@[^\s@]{1,255}$/.test(q);
    const isPhone = /^\+?[0-9][0-9\s-]{5,18}$/.test(q);
    if (!isEmail && !isPhone) return jsonRes({ error: "সঠিক ইমেইল বা ফোন নম্বর দিন" }, 400);
    if (!env.FIREBASE_SA) return jsonRes({ error: "সাময়িক সমস্যা" }, 503);
    const field = isEmail ? "email" : "phone";
    const variants = isEmail ? [...new Set([q, q.toLowerCase()])] : [q];
    const found = {};
    for (const v of variants) {
      const r = await fb(env, "GET", "advertisements", undefined, `orderBy=${encodeURIComponent('"' + field + '"')}&equalTo=${encodeURIComponent(JSON.stringify(v))}&limitToLast=50&`);
      Object.assign(found, r || {});
    }
    const now = Date.now();
    const ads = Object.values(found)
      .filter((a) => a && (field === "email" ? String(a.email || "").toLowerCase() === q.toLowerCase() : a.phone === q))
      .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
      .map((a) => {
        let status = a.status || "pending";
        if (status === "running" && a.endDate && now > a.endDate) status = "ended";
        const trx = String(a.transactionId || "");
        return {
          title: String(a.title || "").slice(0, 200), status,
          packageName: String(a.packageName || "").slice(0, 80), packagePrice: Number(a.packagePrice) || 0,
          paymentMethod: String(a.paymentMethod || "").slice(0, 40),
          trxMasked: trx ? "••••" + trx.slice(-4) : "",
          createdAt: Number(a.createdAt) || 0, startDate: Number(a.startDate) || 0, endDate: Number(a.endDate) || 0,
        };
      });
    return jsonRes({ ads });
  } catch (e) {
    console.error("ad api error", safeMsg(e));
    return jsonRes({ error: "সাময়িক সমস্যা, কিছুক্ষণ পর আবার চেষ্টা করুন" }, 502);
  }
}

const ALLOWED_ORIGINS = [
  "https://arresearcherarnews.github.io", // অ্যাডমিন প্যানেল
  "https://arnews.info",
];

function corsHeaders(request) {
  const origin = request.headers.get("origin") || "";
  if (!ALLOWED_ORIGINS.includes(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-max-age": "86400",
    vary: "Origin",
  };
}

function withCors(request, res) {
  const h = new Headers(res.headers);
  for (const [k, v] of Object.entries(corsHeaders(request))) h.set(k, v);
  return new Response(res.body, { status: res.status, headers: h });
}

// প্রতিটি পথের সীমা: [অনুরোধ-সংখ্যা, সেকেন্ড] (অ্যাডমিন-UID প্রতি) ও সর্বোচ্চ বডি-বাইট
const AI_ROUTES = {
  "/api/ai/status": { limit: [120, 60], body: 4096 },
  "/api/ai/report": { limit: [10, 60], body: 32768 },
  "/api/ai/draft": { limit: [10, 60], body: 65536 },
  "/api/ai/newsroom": { limit: [30, 60], body: 16384 },
  "/api/ai/xpost": { limit: [20, 60], body: 32768 },
  "/api/ai/upload": { limit: [20, 60], body: 15000000 },
  "/api/ai/image": { limit: [10, 60], body: 8192 },
};

async function handleAI(request, env, url, ctx) {
  if (request.method !== "POST") return jsonRes({ error: "POST ব্যবহার করুন" }, 405);
  const route = AI_ROUTES[url.pathname];
  if (!route) return jsonRes({ error: "পাওয়া যায়নি" }, 404);
  // টোকেন-যাচাইয়ের আগেই IP-ভিত্তিক সীমা (ব্রুট-ফোর্স/ফ্লাড ঠেকাতে)
  const pre = await rateLimit(env, request, "ai-ip", 120, 60);
  if (pre) return pre;
  const admin = await requireAdmin(request, env);
  if (!admin) return jsonRes({ error: "অনুমতি নেই" }, 401);
  const rl = await rateLimit(env, request, "ai:" + url.pathname, route.limit[0], route.limit[1], admin.localId);
  if (rl) return rl;
  let input;
  try { input = await readJson(request, route.body); }
  catch (e) { return jsonRes({ error: safeMsg(e) }, e.status || 400); }

  const res = await handleAICore(env, url, input);
  if (!url.pathname.endsWith("/status")) {
    const log = auditLog(env, admin, request, url.pathname, input, res.status);
    if (ctx && ctx.waitUntil) ctx.waitUntil(log); else await log;
  }
  return res;
}

async function handleAICore(env, url, input) {
  try {
    // ব্যবহার ও কার্যকলাপ (অ্যাডমিন প্যানেলের "AI অবস্থা" অংশের জন্য)
    if (url.pathname === "/api/ai/status") {
      const [aiStatus, reportState] = await Promise.all([
        fb(env, "GET", "aiStatus"),
        fb(env, "GET", "reportState"),
      ]);
      const today = dhakaDate();
      const log = aiStatus && aiStatus.log ? (Array.isArray(aiStatus.log) ? aiStatus.log : Object.values(aiStatus.log)) : [];
      return jsonRes({
        today,
        usage: (() => {
          const u = aiStatus && aiStatus.date === today ? { ...(aiStatus.usage || {}) } : {};
          const g = { ...(u.gemini || {}) };
          const names = [...(env.GEMINI_MODEL ? listFrom(env.GEMINI_MODEL) : WRITE_MODELS), ...Object.keys(GEMINI_FREE_LIMITS)];
          for (const n of names) if (g[fbKey(n)] && fbKey(n) !== n) { g[n] = g[fbKey(n)]; delete g[fbKey(n)]; }
          u.gemini = g;
          return u;
        })(),
        log,
        reportsToday: reportState && reportState.date === today ? Number(reportState.count || 0) : 0,
        reportLimit: Number(env.REPORT_LIMIT || 30),
        limits: { gemini: GEMINI_FREE_LIMITS },
        config: {
          geminiModels: env.GEMINI_MODEL ? listFrom(env.GEMINI_MODEL) : WRITE_MODELS,
          workersAi: !!(env.AI && env.AI_MODEL),
          workersAiModel: env.AI_MODEL || "",
        },
      });
    }

    // টাইটেল থেকে গবেষণা-রিপোর্ট
    if (url.pathname === "/api/ai/report") {
      const topic = String(input.title || input.topic || "").trim().replace(/\s+/g, " ").slice(0, 200);
      if (topic.length < 8) return jsonRes({ error: "শিরোনাম বা বিষয়টি একটু বিস্তারিত লিখুন (কমপক্ষে ৮ অক্ষর)" }, 400);
      const out = await createReport(env, topic, input);
      await flushStatus(env, { kind: "report", ok: true, msg: topic.slice(0, 70) + (out.cached ? " (আগের রিপোর্ট খোলা হয়েছে)" : out.enough ? " — ড্রাফট তৈরি" : " — রিভিউ প্রয়োজন") });
      return jsonRes(out);
    }

    if (url.pathname === "/api/ai/draft") {
      let source = String(input.text || "").trim();
      if (input.url) source += "\n" + (await textFromUrl(String(input.url).trim().slice(0, 2000)));
      source = source.trim().slice(0, 14000);
      if (source.length < 30) return jsonRes({ error: "তথ্য বা লিংক দিন (অন্তত কয়েক বাক্য)" }, 400);

      const categories =
        Array.isArray(input.categories) && input.categories.length
          ? input.categories.map((c) => String(c).slice(0, 40)).slice(0, 30)
          : DEFAULT_CATEGORIES;

      const draft = await writeDraft(env, source, categories);
      let check;
      try {
        check = await factCheck(env, draft, source);
      } catch (e) {
        check = { verdict: "unverified", summary: "সত্যতা যাচাই করা যায়নি, নিজে দেখে নিন।", claims: [], sources: [] };
      }
      await flushStatus(env, { kind: "draft", ok: true, msg: String(draft.title || "").slice(0, 70) });
      return jsonRes({ draft, factCheck: check });
    }

    // নিউজরুমের সেটিং/ম্যানুয়াল রান
    if (url.pathname === "/api/ai/newsroom") return jsonRes(await nrHandle(env, input));

    // সংবাদের অংশ থেকে X (টুইটার)-এর জন্য ৩-৪ লাইনের পোস্ট
    if (url.pathname === "/api/ai/xpost") {
      const xTitle = String(input.title || "").trim().slice(0, 300);
      const xBody = String(input.content || "").trim().slice(0, 6000);
      if (xBody.length < 80) return jsonRes({ error: "আগে বিস্তারিত লেখা দিন" }, 400);
      try {
        const r = await aiJSON(env,
          `তুমি AR News-এর সোশ্যাল মিডিয়া সম্পাদক। নিচের সংবাদ থেকে X (টুইটার)-এর জন্য পোস্ট লেখো।\n` +
          `নিয়ম: ঠিক ৩-৪ লাইন, প্রতিটি লাইন নতুন লাইনে; প্রথম লাইনে মূল খবর, পরের লাইনে সবচেয়ে গুরুত্বপূর্ণ তথ্য; শেষ লাইনে ১-২টি হ্যাশট্যাগ।\n` +
          `শুধু সংবাদে থাকা তথ্য ব্যবহার করো — নতুন নাম, সংখ্যা, দাবি বা অনুমান যোগ করবে না। ক্লিকবেইট বা অতিরঞ্জন নয়। মোট ২৬০ অক্ষরের মধ্যে। প্রমিত বাংলা।\n\n` +
          `শিরোনাম: ${xTitle}\n${xBody}\n\nশুধু JSON: {"xPost":""}`,
          { temperature: 0.3, prefer: env.AI && env.AI_MODEL ? "workers" : "gemini" });
        let x = String(r.xPost || "").replace(/\r/g, "").split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 5).join("\n");
        x = xTrim(x, X_LIMIT); // X-এর আসল গণনায় (লিংক ২৩, ইমোজি ২, NFC) ২৮০-এর মধ্যে
        if (!x) return jsonRes({ error: "AI পোস্ট লিখতে পারেনি, আবার চেষ্টা করুন" }, 500);
        return jsonRes({ xPost: x });
      } catch (e) {
        return jsonRes({ error: String((e && e.message) || e).slice(0, 200) }, 500);
      }
    }

    // ছবি আপলোড: ImgBB key শুধু Worker-এ থাকে (ব্রাউজারে নয়)
    if (url.pathname === "/api/ai/upload") {
      if (!env.IMGBB_API_KEY) return jsonRes({ error: "Worker-এ IMGBB_API_KEY (secret) সেট করা নেই" }, 500);
      const img = String(input.image || "").replace(/^data:[^,]+,/, "").trim();
      if (img.length < 100) return jsonRes({ error: "ছবি পাওয়া যায়নি" }, 400);
      if (img.length > 14000000) return jsonRes({ error: "ছবি খুব বড় (সর্বোচ্চ প্রায় ১০ MB)" }, 413);
      if (!isImageB64(img)) return jsonRes({ error: "শুধু JPG/PNG/WebP/GIF ছবি চলবে" }, 400);
      const fd = new FormData();
      fd.append("image", img);
      const up = await fetch("https://api.imgbb.com/1/upload?key=" + env.IMGBB_API_KEY, { method: "POST", body: fd, signal: AbortSignal.timeout(25000) });
      const uj = await up.json().catch(() => null);
      if (!uj || !uj.success || !uj.data || !uj.data.url) throw new Error((uj && uj.error && uj.error.message) || "আপলোড ব্যর্থ");
      return jsonRes({ url: String(uj.data.url) });
    }

    if (url.pathname === "/api/ai/image") {
      if (!env.AI) return jsonRes({ error: "Workers AI (AI) বাইন্ডিং যোগ করা নেই" }, 500);
      const prompt = String(input.prompt || "").trim().slice(0, 500);
      if (!prompt) return jsonRes({ error: "ছবির বর্ণনা দিন" }, 400);
      const r = await aiRun(env, "@cf/black-forest-labs/flux-1-schnell", {
        prompt: prompt + ", editorial illustration, no text, no letters, no real people",
        steps: 4,
      });
      if (!r || !r.image) throw new Error("ছবি তৈরি হয়নি");
      return jsonRes({ image: "data:image/jpeg;base64," + r.image });
    }
  } catch (e) {
    const em = safeMsg(e);
    console.error("AI API error", url.pathname, em);
    if (!url.pathname.endsWith("/status")) {
      await flushStatus(env, { kind: url.pathname.split("/").pop(), ok: false, msg: "ব্যর্থ", error: em }).catch(() => {});
    }
    // Firebase / AI সেবা সাময়িক ব্যর্থ হলে ৫০২ (অ্যাডমিন প্যানেল নিজে আবার চেষ্টা করতে পারে); বাকিটা ৫০০
    return jsonRes({ error: em }, /^Firebase|fetch failed|timed? ?out|aborted|Gemini|Workers AI|AI /i.test(em) ? 502 : 500);
  }
  return jsonRes({ error: "পাওয়া যায়নি" }, 404);
}

// ============================================================
// AI নিউজরুম (স্বয়ংক্রিয়) — cron নিয়মিত জাগে; অ্যাডমিন প্যানেলের সময়সূচি অনুযায়ী দরকার হলেই চলে (cron "*/10 * * * *" রাখুন — নিচের স্লট-টীকা দেখুন)।
// সময়সূচি: newsroomConfig/startMin ও endMin (ঢাকা সময়, মিনিটে; ডিফল্ট সকাল ৫:০০–রাত ৮:০০) এবং intervalHours (১ বা ২)। স্লট = শুরু থেকে শেষ পর্যন্ত প্রতি বিরতিতে একটি; স্লটের সময় পেরোনোর NR_GRACE (৪০) মিনিটের মধ্যে cron না জাগলে স্লট বাদ যায়।
// প্রতি স্লটে সর্বোচ্চ ১টি খবর (প্রার্থী বিষয় একে একে চেষ্টা হয়); মানসম্মত খবর না পেলে স্লট বাদ। বিষয়-গুচ্ছ ঘূর্ণন ও অগ্রাধিকার অনুযায়ী বাছাই হয়।
// ধাপ: বিষয় বাছাই → একাধিক সূত্র সংগ্রহ → গবেষণা/যাচাই/বাংলা রিপোর্ট (লেখক: Workers AI, ফলব্যাক Gemini) → আলাদা সম্পাদক-QA (Gemini) → কঠোর গেট
//      → প্রমাণ কম হলে খবরটি নিজে বাতিল ও মুছে ফেলা (autoDelete) → গেট পাস + autoPublish চালু হলে প্রকাশ, নইলে ড্রাফটে।
// নিরাপত্তা: ডিফল্টে অটো-প্রকাশ বন্ধ (DRY-RUN) — অ্যাডমিন স্পষ্টভাবে autoPublish চালু না করলে সবই ড্রাফটে যায়। কিল-সুইচ: newsroomConfig/enabled = false।
// লেখে শুধু: drafts/, posts/ (নতুন কী), newsroomRuns/, newsroomState/, newsroomConfig/ — মোছে শুধু প্রমাণ-কম অনুমোদনহীন ড্রাফট।
// ============================================================
// Cloudflare প্রতি Worker-রানে বাইরের অনুরোধ (fetch/Firebase/AI) সীমিত করে — ফ্রি প্ল্যানে ৫০টি। তাই সব fetch গোনা হয় এবং সীমার কাছে এলে কাজ থামিয়ে পরের ধাপে চালানো হয়।
let SUBS = 0;
let SUBS_ACTIVE = 0; // নিউজরুম রান চলছে এমন কলের সংখ্যা; অন্য সময়ের (প্যানেলের API) অনুরোধ গোনা হয় না
const _nativeFetch = globalThis.fetch;
globalThis.fetch = function (...a) { if (SUBS_ACTIVE > 0) SUBS++; return _nativeFetch.apply(globalThis, a); };
function aiRun(env, model, input) { if (SUBS_ACTIVE > 0) SUBS++; return env.AI.run(model, input); }
const nrLimit = (env) => Number(env.SUBREQUEST_LIMIT) || 45; // ফ্রি: ৫০ (৫টি নিরাপত্তা-মার্জিন)। Workers Paid প্ল্যানে SUBREQUEST_LIMIT=900 দিন

// সংবেদনশীল বিষয় (মানুষের রিভিউ লাগবে)। শব্দের শুরুতে বর্ণ/চিহ্ন থাকলে মেলে না (যেমন নামের ভেতরের "রায়"), তবে পরে বিভক্তি (-ের, -কে ইত্যাদি) চলে।
// আগের অতি-বিস্তৃত শব্দ ("শেয়ার", "ডলার", "শিশু", "রোগ", এমনি "রায়") সরিয়ে নির্দিষ্ট প্রসঙ্গে সীমিত করা হয়েছে; স্বাস্থ্য/রাজনীতি ক্যাটাগরি আলাদাভাবে ধরা হয়।
const NR_SENSITIVE_RE = new RegExp(
  "(?<![\\p{L}\\p{M}])(?:মৃত্যু|নিহত|হত্যা|ধর্ষণ|নির্যাতন|আত্মহত্যা|সাম্প্রদায়িক|দাঙ্গা|ধর্মীয়|নির্বাচন|যুদ্ধ|হামলা|জঙ্গি|সন্ত্রাস|গ্রেফতার|গ্রেপ্তার|মামলা|অভিযোগ|চিকিৎসা|ওষুধ|টিকা|গুজব|অপহরণ|ভূমিকম্প|দুর্ঘটনা|শেয়ার ?বাজার|শেয়ারদর|বিনিয়োগ|ডলারের (?:দাম|দর)|শিশু(?:দের)? (?:শ্রম|বিয়ে|পাচার|যৌন))",
  "u"
);
// "রায়" শুধু আদালতের প্রসঙ্গে (নাম বা অন্য শব্দের অংশ নয়)
const NR_RAY_RE = /(?<![\p{L}\p{M}])রায়(?:ের|ে)?(?![\p{L}\p{M}])/u;
const NR_COURT_RE = /(আদালত|কোর্ট|বিচারক|ট্রাইব্যুনাল|ট্রাইবুনাল)/;
const nrIsSensitive = (t) => NR_SENSITIVE_RE.test(t) || (NR_RAY_RE.test(t) && NR_COURT_RE.test(t));
const NR_SENSITIVE_CATS = ["রাজনীতি", "স্বাস্থ্য"];
const enDigits = (s) => String(s).replace(/[০-৯]/g, (d) => "০১২৩৪৫৬৭৮৯".indexOf(d));
const DAY = 86400000;

async function nrRss(u) {
  try {
    const r = await fetch(u, { headers: { "user-agent": "Mozilla/5.0 ARNewsBot" }, signal: AbortSignal.timeout(8000) });
    return r.ok ? parseFeed(await r.text()) : [];
  } catch (e) { return []; }
}

// আন্তর্জাতিক বিষয়-গুচ্ছ (ঘূর্ণন ও অগ্রাধিকার)। পোস্টের ক্যাটাগরি AI সাইটের বিদ্যমান ক্যাটাগরি থেকে নিজে মিলিয়ে নেয়।
const NR_THEMES = [
  { key: "sci", bn: "বিজ্ঞান ও প্রযুক্তি", en: "Science & Technology", q: "technology OR science breakthrough OR artificial intelligence" },
  { key: "space", bn: "মহাকাশ ও জ্যোতির্বিজ্ঞান", en: "Space & Astronomy", q: "NASA OR ESA OR astronomers OR space telescope OR spacecraft" },
  { key: "research", bn: "গবেষণা ও আবিষ্কার", en: "Research & Discoveries", q: "researchers discover OR new study published Nature OR Science" },
  { key: "world", bn: "বিশ্ব ও আন্তর্জাতিক", en: "World & International", q: "international OR United Nations OR summit OR diplomacy" },
  { key: "econ", bn: "বৈশ্বিক অর্থনীতি ও ব্যবসা", en: "Global Economy & Business", q: "global economy OR central bank OR trade OR markets" },
  { key: "env", bn: "পরিবেশ ও জলবায়ু", en: "Environment & Climate", q: "climate OR environment OR emissions OR biodiversity" },
  { key: "health", bn: "স্বাস্থ্য ও চিকিৎসা বিজ্ঞান", en: "Health & Medical Science", q: "medical research OR WHO OR clinical trial OR public health study" },
  { key: "society", bn: "সমাজ ও মানবিক", en: "Society & Human Interest", q: "human interest OR society OR culture OR education" },
];
const NR_THEME_KEYS = NR_THEMES.map((x) => x.key);
// বড়/নির্ভরযোগ্য সংবাদমাধ্যম ও প্রাথমিক উৎস — এদের একটি সূত্রই যথেষ্ট (যাচাই "verified" ও কোনো বিরোধ না থাকলে)
const NR_TRUSTED = /(reuters|associated press|\bap news\b|apnews|bbc|bloomberg|al jazeera|aljazeera|nasa|\besa\b|esa\.int|who\.int|world health|\bnature\b|science\.org|sciencemag|guardian|new york times|nytimes|washington post|washingtonpost|financial times|ft\.com|wall street journal|wsj|\bafp\b|france 24|\bdw\b|dw\.com|\bnpr\b|economist|scientific american|new scientist|united nations|un news|\bcnn\b|sky news|\bpbs\b|smithsonian|lancet|nih\.gov|noaa|\bcern\b)/i;

// শুধু outlet-নাম ও হোস্টনেম দিয়ে মেলানো — শিরোনামের লেখায় "BBC"/"NASA" থাকলেই বিশ্বস্ত ধরা হবে না
function nrIsTrusted(s) {
  let host = "";
  try { host = new URL(s.url).hostname; } catch (e) { /* ignore */ }
  return NR_TRUSTED.test(`${s.name || ""} ${host}`);
}

// গেটে দরকারি ন্যূনতম স্বাধীন সূত্র: বড়/নির্ভরযোগ্য মাধ্যমের পুরো লেখা পড়া গেলে ১টি, নইলে সেটিং (২ বা ৩)
function nrNeedSources(cfg, v) {
  if (cfg.minSources === 1) return 1; // একক-সূত্র মোড: যেকোনো একটি সূত্রই যথেষ্ট (দাবির উদ্ধৃতি সেই সূত্রের লেখায় মিলতে হবে)
  const trusted = cfg.trustedOne && (v.sources || []).some((s) => s.read && nrIsTrusted(s));
  return trusted ? 1 : cfg.minSources;
}

// অ্যাডমিন-সেটিং (ডিফল্টসহ)
function nrCfg(raw, env) {
  const c = raw || {};
  const pick = (v, list, d) => (list.includes(Number(v)) ? Number(v) : d);
  const mins = (v, d) => { const n = Number(v); return v !== null && v !== undefined && v !== "" && Number.isInteger(n) && n >= 0 && n <= 1439 ? n : d; };
  const startMin = mins(c.startMin, 300); // সকাল ৫:০০
  let endMin = mins(c.endMin, 1200); // রাত ৮:০০
  if (endMin < startMin) endMin = startMin;
  const seen = new Set(), themes = [];
  for (const x of Array.isArray(c.themes) ? c.themes : []) {
    if (x && NR_THEME_KEYS.includes(x.key) && !seen.has(x.key)) { seen.add(x.key); themes.push({ key: x.key, enabled: x.enabled !== false }); }
  }
  for (const k of NR_THEME_KEYS) if (!seen.has(k)) themes.push({ key: k, enabled: true });
  return {
    enabled: c.enabled !== false,
    autoPublish: c.autoPublish === true, // ডিফল্ট বন্ধ (DRY-RUN): অ্যাডমিন প্যানেল থেকে স্পষ্টভাবে চালু করলে তবেই নিজে প্রকাশ
    autoDelete: c.autoDelete !== false,
    trustedOne: c.trustedOne !== false, // বড় সংবাদমাধ্যম/প্রাথমিক উৎস হলে ১টি সূত্রই যথেষ্ট
    startMin, endMin,
    intervalHours: pick(c.intervalHours, [1, 2], 1),
    dailyMax: pick(c.dailyMax, [4, 8, 12, 16, 24], 16),
    minSources: pick(c.minSources, [1, 2, 3], [1, 2, 3].includes(Number(env.MIN_SOURCES)) ? Number(env.MIN_SOURCES) : 1), // ১ = যেকোনো একটি সূত্রই যথেষ্ট
    writer: c.writer === "gemini" ? "gemini" : "workers",
    themes,
  };
}
// দিনের স্লট (মিনিট, ঢাকা সময়): শুরু থেকে শেষ পর্যন্ত বিরতি ধরে
function nrSlots(cfg) { const out = []; for (let m = cfg.startMin; m <= cfg.endMin; m += cfg.intervalHours * 60) out.push(m); return out; }
const NR_GRACE = 40; // স্লটের সময় পেরোনোর পর এত মিনিট পর্যন্ত কাজ শুরু করা যায়; তারপর স্লট বাদ
function nrDhakaMin(now) {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(now)).split(":");
  return Number(p[0]) * 60 + Number(p[1]);
}
// স্লটের অবস্থা: সংখ্যা (পুরোনো ডেটা) বা {status:"done"|"failed"} = শেষ; {status:"retry", tries, retryAt} = আবার চেষ্টা হবে
const NR_SLOT_TRIES = 3; // একটি স্লটে সর্বোচ্চ কতবার (সাময়িক ব্যর্থতায়) চেষ্টা
const NR_RETRY_WAIT = 5 * 60000; // ব্যর্থ হলে অন্তত এত পরে আবার
const nrSlotFinished = (st) => typeof st === "number" || (!!st && (st.status === "done" || st.status === "failed"));
async function nrMarkSlot(env, key, val) { if (key) await fb(env, "PUT", `newsroomState/slots/${key}`, val); }
function nrDueSlot(cfg, nowMin) {
  const s = nrSlots(cfg).filter((m) => m <= nowMin && nowMin - m <= NR_GRACE);
  return s.length ? s[s.length - 1] : null;
}
// চালু ক্যাটাগরিগুলো অগ্রাধিকার-ক্রমে; আগেরবারের (last) পরেরটি থেকে ঘুরিয়ে শুরু
function nrThemeOrder(cfg, rot) {
  const list = cfg.themes.filter((x) => x.enabled).map((x) => NR_THEMES.find((t) => t.key === x.key));
  if (!list.length) return [];
  const i = list.findIndex((x) => x.key === (rot && rot.last));
  const start = i >= 0 ? (i + 1) % list.length : 0;
  return [...list.slice(start), ...list.slice(0, start)];
}
const nrAiOpts = (cfg, env) => ({ prefer: cfg.writer === "workers" && env.AI && env.AI_MODEL ? "workers" : "gemini", social5: true, intl: true, trustedOne: cfg.trustedOne === true, singleOk: cfg.minSources === 1 });

// লেখার ভেতর থেকে তথ্যসূত্র/লিংক/[১] চিহ্ন সরানো (সূত্র আলাদা ক্ষেত্রে থাকে, লেখায় নয়)
function nrCleanContent(text) {
  return String(text || "")
    .replace(/\(\s*(?:তথ্য)?সূত্র[^)]*\)/g, "")
    .replace(/\[\s*[০-৯\d]+(?:\s*[,–-]\s*[০-৯\d]+)*\s*\]/g, "")
    .replace(/https?:\/\/\S+/g, "")
    .split("\n")
    .filter((l) => !/^\s*(?:তথ্যসূত্র|সূত্রসমূহ|সূত্র|উৎস|Sources?|References?)\s*[:：\-–]/i.test(l))
    .join("\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+([।,])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ধাপ ১: প্রতিটি চালু ক্যাটাগরির সাম্প্রতিক আন্তর্জাতিক শিরোনাম দেখে প্রার্থী বাছাই; ঘূর্ণনের পালা আগে, বড় খবর থাকলে ব্যতিক্রম
const nrGnewsEn = (q) => `https://news.google.com/rss/search?q=${encodeURIComponent(q + " when:2d")}&hl=en-US&gl=US&ceid=US:en`;
async function nrPickTopics(env, cfg, rot, recent) {
  const order = nrThemeOrder(cfg, rot);
  if (!order.length) return [];
  const feeds = await Promise.all(order.map((th) => nrRss(nrGnewsEn(th.q))));
  const block = order.map((th, i) => `## ${th.key} (${th.en})\n${feeds[i].slice(0, 8).map((x) => x.title).join("\n") || "—"}`).join("\n\n");
  const r = await aiJSON(env,
    `আজ ${dhakaDate()}। তুমি AR News-এর আন্তর্জাতিক সংবাদ সম্পাদক। নিচে প্রতিটি বিষয়-গুচ্ছের সাম্প্রতিক শিরোনাম। প্রতিটি গুচ্ছ থেকে সবচেয়ে গুরুত্বপূর্ণ, নতুন (শেষ ২-৩ দিনের) ও পাঠকের আগ্রহের ১-২টি খবর বাছো।\n` +
    `- topic: ইংরেজিতে নির্দিষ্ট, সার্চযোগ্য বাক্যাংশ (৫-১২ শব্দ; মূল নাম/স্থান সহ)।\n` +
    `- importance: ১-১০ (বিশ্বব্যাপী গুরুত্ব ও নতুনত্ব); ৯-১০ কেবল সত্যিই বড় খবরে।\n` +
    `- eventDate: ঘটনার তারিখ (YYYY-MM-DD; না জানলে "")।\n` +
    `- এড়াও: ৭ দিনের বেশি পুরোনো ঘটনা, গুজব, অপ্রমাণিত দাবি, সদ্য-ঘটা মৃত্যু/সহিংসতার বিস্তারিত, এবং এই আগের বিষয়গুলো: ${recent.slice(0, 30).join(" | ") || "নেই"}\n\n` +
    `${block}\n\nশুধু JSON: {"items":[{"theme":"sci","topic":"","importance":0,"eventDate":""}]}`,
    { temperature: 0.3 });
  const items = (Array.isArray(r.items) ? r.items : [])
    .filter((x) => x && NR_THEME_KEYS.includes(x.theme) && String(x.topic || "").trim().length >= 8 && Number(x.importance) >= 4)
    .map((x) => ({ theme: x.theme, topic: String(x.topic).trim().slice(0, 200), importance: Number(x.importance) || 0, eventDate: String(x.eventDate || "") }));
  const by = {};
  for (const x of items) (by[x.theme] = by[x.theme] || []).push(x);
  for (const k of Object.keys(by)) by[k].sort((a, b) => b.importance - a.importance);
  let keys = order.map((th) => th.key).filter((k) => by[k]);
  // বড় খবর (৯+) থাকলে এবং পালার ক্যাটাগরির সেরা খবর সাধারণ (৬ বা কম) হলে বড় খবরটিকে আগে
  const big = keys.find((k) => by[k][0].importance >= 9);
  if (big && keys[0] !== big && by[keys[0]][0].importance <= 6) keys = [big, ...keys.filter((k) => k !== big)];
  return keys.flatMap((k) => by[k]).slice(0, 6);
}

// ধাপ ২: স্বাধীন সম্পাদক-QA (লেখক থেকে আলাদা মডেল-পথ: Gemini আগে; লেখককে বিশ্বাস করে না)
async function nrEditorQA(env, v, evd) {
  const r = await aiJSON(env,
    `তুমি AR News-এর কঠোর চিফ সাব-এডিটর। নিচের খসড়াটি শুধু সূত্র-তথ্যের সাথে মিলিয়ে যাচাই করো; নিজের জানা ব্যবহার করবে না।\n` +
    `খসড়া শিরোনাম: ${v.title}\n${v.content}\n\n---\n${evidenceBlock(evd)}\n\n` +
    `মানদণ্ড (প্রতিটি ০-১০০): accuracy (সব নাম/সংখ্যা/দাবি সূত্রে আছে?), neutrality, language (প্রমিত পেশাদার বাংলা, ব্যাকরণ), originality (সূত্রের বাক্য নকল নয়), headline (সঠিক ও ক্লিকবেইট নয়)।\n` +
    `unsupported = খসড়ার যেসব বাক্য/তথ্য সূত্রে নেই (থাকলে সব লেখো)। approve=true শুধু যদি unsupported খালি এবং কোনো মানদণ্ড ৮৫-এর নিচে নয়।\n` +
    `শুধু JSON: {"accuracy":0,"neutrality":0,"language":0,"originality":0,"headline":0,"unsupported":[""],"issues":[""],"approve":false}`,
    { temperature: 0.1, prefer: "gemini" });
  const n = (x) => Math.max(0, Math.min(100, Number(x) || 0));
  return {
    accuracy: n(r.accuracy), neutrality: n(r.neutrality), language: n(r.language), originality: n(r.originality), headline: n(r.headline),
    unsupported: strArr(r.unsupported), issues: strArr(r.issues), approve: r.approve === true,
  };
}

// ---------- লেখার নিচে "সূত্র: …" ----------
// যে সংবাদমাধ্যম থেকে তথ্য নেওয়া হয়েছে তাদের নাম: আগে যেসব সূত্রের উদ্ধৃতি কোডে মিলেছে, না হলে যাদের পুরো লেখা পড়া হয়েছে, না হলে প্রথম সূত্র
function nrSourceNames(v) {
  const names = [];
  const add = (n) => { n = String(n || "").trim().slice(0, 60); if (n && !names.includes(n)) names.push(n); };
  for (const c of v.claims || []) for (const sp of c.support || []) if (sp.found) add(sp.name);
  if (!names.length) for (const x of v.sources || []) if (x.read) add(x.name);
  if (!names.length) for (const x of (v.sources || []).slice(0, 2)) add(x.name);
  return names.slice(0, 6);
}
function withSourceLine(content, v) {
  const body = String(content || "").replace(/\n+\s*সূত্র\s*[:：][^\n]*$/, "").trimEnd(); // AI নিজে লিখে ফেললে বাদ দিয়ে আমাদেরটি
  const names = nrSourceNames(v);
  if (!body || !names.length) return body;
  const origins = (v.independence && v.independence.origins) || names.length;
  return `${body}\n\nসূত্র: ${names.join(", ")}` + (origins < 2 ? " (একটি সূত্রের ভিত্তিতে প্রস্তুত)" : "");
}

// ধাপ ৩: কোড-নির্ধারিত গেট — ফাঁকা তালিকা = সব পাস
function nrGate(env, cfg, v, evd, qa) {
  const fails = [];
  const minQa = Number(env.MIN_QA_SCORE || 75);
  if (!v.enough || !v.content) fails.push("প্রমাণ অপর্যাপ্ত বা লেখা তৈরি হয়নি");
  const needSrc0 = nrNeedSources(cfg, v);
  // একক-সূত্র মোডে "partially_verified" (একটি মূল-উৎস) গ্রহণযোগ্য; নইলে শুধু "verified"
  if (!(v.verdict === "verified" || (needSrc0 === 1 && v.verdict === "partially_verified"))) fails.push(`যাচাই-স্ট্যাটাস: ${v.verdict}`);
  const indep = Number(v.independentSources) || 0; // কোডে গোনা মূল-উৎস (AI কেবল কমাতে পারে)
  const readOrig = (evd.independence && evd.independence.readOrigins) || 0;
  // বড়/নির্ভরযোগ্য সংবাদমাধ্যম বা প্রাথমিক উৎসের পুরো লেখা পড়া গেলে একটি সূত্রই যথেষ্ট
  const needSrc = nrNeedSources(cfg, v);
  const trusted = needSrc === 1;
  if (indep < needSrc) fails.push(`স্বাধীন সূত্র ${indep}টি (দরকার ${needSrc})`);
  // দাবি-ভিত্তিক প্রমাণ: AI-র "verified" বা QA-স্কোর যথেষ্ট নয় — মূল দাবির উদ্ধৃতি কোডে সূত্রের লেখার সাথে মিলতে হবে
  const gr = v.grounding || {};
  const coreC = (v.claims || []).filter((c) => c.core);
  if (!coreC.length) fails.push("মূল দাবি চিহ্নিত নেই");
  else {
    const weak = coreC.filter((c) => c.foundRead < 1 || c.foundOrigins < needSrc);
    if (weak.length) fails.push(`মূল দাবির ${weak.length}টি সূত্রের উদ্ধৃতির সাথে (দরকার ${needSrc}টি মূল-উৎস থেকে) মেলেনি`);
  }
  if (gr.downgraded) fails.push(`${gr.downgraded}টি দাবির উদ্ধৃতি সূত্রে মেলেনি (AI "যাচাইকৃত" বললেও)`);
  if (gr.staleSources) fails.push("সমর্থক সূত্রগুলো ১৪ দিনের চেয়ে পুরোনো");
  if (readOrig < Math.max(1, needSrc)) fails.push(`${Math.max(1, needSrc)}টির কম মূল-উৎসের পুরো লেখা পড়া গেছে (পড়া: ${readOrig}টি)`);
  if (v.eventDate) {
    const age = (Date.now() - Date.parse(v.eventDate)) / DAY;
    if (age > 14) fails.push(`পুরোনো ঘটনা (${Math.round(age)} দিন আগের)`);
  }
  if ((v.conflicts || []).length) fails.push("সূত্রে পরস্পরবিরোধী তথ্য");
  if (nrIsSensitive(`${v.title} ${v.content}`) || NR_SENSITIVE_CATS.includes(v.category)) fails.push("সংবেদনশীল বিষয়");
  const tl = String(v.title || "").length;
  if (tl < 10 || tl > 120) fails.push("শিরোনামের দৈর্ঘ্য");
  if (String(v.content || "").length < 600) fails.push("লেখা খুব ছোট");
  if (/[*#]|^\s*[-•]/m.test(v.content || "")) fails.push("মার্কডাউন/বুলেট আছে");
  const evText = enDigits(evidenceBlock(evd)).replace(/,/g, "");
  const nums = [...new Set(enDigits(`${v.title} ${v.content}`).replace(/,/g, "").match(/\d+(?:\.\d+)?/g) || [])];
  // সংখ্যা পুরো টোকেন হিসেবে মেলানো (আগে সাবস্ট্রিং ছিল: "20" সংখ্যাটি "2026"-এর ভেতরে পেয়ে ভুলে পাস করত)
  const numKey = (n) => String(parseFloat(n));
  const evNums = new Set((evText.match(/\d+(?:\.\d+)?/g) || []).map(numKey));
  const missing = nums.filter((n) => (parseFloat(n) > 10 || n.includes(".")) && !evNums.has(numKey(n))); // ১০ পর্যন্ত পূর্ণসংখ্যা শব্দেও লেখা হয় — বাদ
  if (missing.length) fails.push("সূত্রে নেই এমন সংখ্যা: " + missing.slice(0, 5).join(", "));
  if (!qa) fails.push("সম্পাদক-QA হয়নি");
  else {
    // QA এখন সহায়ক: প্রমাণ-যাচাই কোডে আলাদা হয়; তাই "approve" না লাগিয়ে, সূত্রহীন বাক্য ২টির বেশি এবং কোনো স্কোর কম হলে তবেই আটকাই
    if (qa.unsupported.length > 1) fails.push("সূত্রহীন বাক্য: " + qa.unsupported.slice(0, 2).join(" / "));
    for (const k of ["accuracy", "neutrality", "language", "originality", "headline"]) if (qa[k] < minQa) fails.push(`${k} স্কোর ${qa[k]} < ${minQa}`);
  }
  return fails;
}

// ঘটনার সাথে মানানসই ছবি (Workers AI) → ImgBB-তে হোস্ট। সবসময় "AI-নির্মিত প্রতীকী চিত্র" হিসেবে চিহ্নিত; আসল ঘটনার ছবি বা বাস্তব ব্যক্তি নয়।
async function nrImage(env, prompt) {
  if (!env.AI || !env.IMGBB_API_KEY || !String(prompt || "").trim()) return "";
  try {
    const r = await aiRun(env, "@cf/black-forest-labs/flux-1-schnell", {
      prompt: String(prompt).slice(0, 400) + ", realistic editorial photograph style, natural light, no text, no letters, no logos, no identifiable real people, no violence",
      steps: 4,
    });
    if (!r || !r.image) return "";
    const fd = new FormData();
    fd.append("image", r.image);
    const u = await fetch("https://api.imgbb.com/1/upload?key=" + env.IMGBB_API_KEY, { method: "POST", body: fd, signal: AbortSignal.timeout(25000) });
    const j = await u.json();
    return j && j.success && j.data && j.data.url ? String(j.data.url) : "";
  } catch (e) { return ""; }
}

// আগের অনুমোদনহীন "রিভিউ প্রয়োজন" (প্রমাণ-কম) ড্রাফট ২৪ ঘণ্টা পর নিজে মোছা — প্রকাশিত/অপেক্ষমাণ কিছু ছোঁয়া হয় না
async function nrCleanup(env) {
  const all = (await fb(env, "GET", "drafts", undefined, 'orderBy="$key"&limitToLast=150&').catch(() => null)) || {};
  const cutoff = Date.now() - DAY;
  const upd = {};
  let n = 0;
  for (const [id, d] of Object.entries(all)) {
    if (d && d.reviewStatus === "review_required" && Number(d.createdAt || 0) < cutoff) { upd[`drafts/${id}`] = null; n++; }
  }
  if (n) await fb(env, "PATCH", "", upd);
  return n;
}

async function nrRunOne(env, cfg, kind, topic, runId, categories, meta = {}) {
  const rec = { kind, topic, theme: meta.theme || "", at: Date.now() };
  const seenKey = "t" + (await sha1(normTopic(topic)));
  const seen = Number(await fb(env, "GET", `newsroomState/seen/${seenKey}`)) || 0;
  if ((seen > 0 && Date.now() - seen < 30 * DAY) || (seen < 0 && Date.now() + seen < 3 * DAY)) return { ...rec, result: "skipped_duplicate" };
  const found = await findNews(topic);
  const evd = await gatherEvidence(found, nrLimit(env) < 100 ? 4 : 5);
  if (evd.headlines.length < (cfg.minSources === 1 ? 1 : 3)) return { ...rec, result: "skipped_few_sources", found: evd.headlines.length };

  const v = await researchReport(env, topic, categories, "", AbortSignal.timeout(8 * 60000), evd, "", nrAiOpts(cfg, env));
  if (v.content) v.content = nrCleanContent(v.content);
  // সবচেয়ে লম্বা ধাপ (AI) পেরোল: মেয়াদ বাড়াই; লক অন্য কেউ নিয়ে থাকলে ড্রাফট/পোস্ট তৈরি না করেই থামি (ডুপ্লিকেট ঠেকাতে)
  if (meta.owner && !(await lockRenew(env, NR_LOCK, meta.owner))) return { ...rec, result: "error", error: "লক হারিয়েছে — বাতিল (অন্য রান দখল নিয়েছে)" };
  const hasText = !!(v.enough && v.content);
  const qa = hasText ? await nrEditorQA(env, v, evd).catch(() => null) : null;
  const fails = nrGate(env, cfg, v, evd, qa);
  // শুধু "সংবেদনশীল বিষয়" ছাড়া অন্য যেকোনো কারণে গেটে আটকালে (প্রমাণ কম, সূত্র কম, QA-তে ব্যর্থ) খবরটি ঝুলিয়ে না রেখে বাতিল ও মুছে ফেলা হয়।
  // শুধু সংবেদনশীল খবরই মানুষের রিভিউয়ের জন্য ড্রাফটে থাকে।
  const onlySensitive = fails.length > 0 && fails.every((f) => /সংবেদনশীল/.test(f));
  const drop = !hasText || v.verdict === "false_misleading" || (fails.length > 0 && !onlySensitive);
  if (drop && cfg.autoDelete) {
    await fb(env, "PUT", `newsroomState/seen/${seenKey}`, -Date.now());
    return { ...rec, result: "discarded_weak_evidence", fails: fails.slice(0, 3) };
  }

  const pass = fails.length === 0;
  // অটো-প্রকাশের অপরিবর্তনীয় শর্ত: প্রকৃত verdict "verified" না হলে কখনোই নয় — ভবিষ্যতে গেট বদলালেও ভুল স্ট্যাটাসে প্রকাশ ঠেকায়
  const willPublish = pass && cfg.autoPublish === true && (v.verdict === "verified" || (nrNeedSources(cfg, v) === 1 && v.verdict === "partially_verified"));
  if (hasText) v.content = withSourceLine(v.content, v); // লেখার নিচে সূত্রের নাম (গেটের সংখ্যা-মেলানোর পরে যোগ হয়)
  const now = Date.now();
  const id = now.toString(36) + Math.random().toString(36).slice(2, 6);
  const imageUrl = hasText ? await nrImage(env, v.imagePrompt) : "";

  const base = {
    topic, kind, auto: true, runId, theme: meta.theme || "", slot: meta.slot == null ? null : meta.slot, eventDate: v.eventDate || meta.eventDate || "", qa: qa || null, gateFailures: fails, needSources: nrNeedSources(cfg, v), independence: v.independence || null, coreEvent: v.coreEvent || null, grounding: v.grounding || null,
    sources: v.sources, claims: v.claims, verificationStatus: v.verdict, independentSources: v.independentSources,
    primarySource: false, uncertainties: v.uncertainties,
    warnings: [...v.conflicts, ...(v.sharedOriginNote ? [v.sharedOriginNote] : []), ...((v.grounding && v.grounding.notes) || [])],
    report: v.report, titleOptions: v.titleOptions, imagePrompt: v.imagePrompt, socialPost: v.socialPost,
    imageUrl, imageAi: !!imageUrl, createdAt: now, updatedAt: now,
  };
  const draft = hasText
    ? {
        ...base, title: v.title || topic, summary: v.summary, content: v.content, category: v.category,
        seoTitle: v.seoTitle, metaDescription: v.metaDescription, keywords: v.keywords, slug: makeSlug(v.slug, id),
        reviewStatus: willPublish ? "approved" : "pending_review",
        reviewNote: pass ? (willPublish ? "" : "সব গেট পাস — DRY-RUN, অ্যাডমিন অনুমোদন দিন") : fails.join(" | "),
      }
    : { ...base, title: topic, category: v.category, reviewStatus: "review_required", reviewNote: reviewReason(v) };

  let postId = null;
  if (willPublish) {
    // প্রকাশ অপরিবর্তনীয়: লক হারিয়ে গেলে (অন্য রান দখল নিয়েছে) প্রকাশ না করে থামি
    if (meta.owner && !(await lockRenew(env, NR_LOCK, meta.owner))) {
      return { ...rec, result: "error", error: "লক হারিয়েছে — প্রকাশ বাতিল (অন্য রান দখল নিয়েছে)" };
    }
    const multi = ((v.independence && v.independence.origins) || 0) >= 2;
    const body = v.content +
      "\n\n(এই সংবাদ AI সহায়তায় তৈরি এবং " + (multi ? "একাধিক সূত্রের" : "উল্লিখিত সূত্রের") + " সাথে স্বয়ংক্রিয়ভাবে মিলিয়ে দেখা হয়েছে; এটি স্বয়ংক্রিয় যাচাই, চূড়ান্ত নিশ্চয়তা নয়।" + (imageUrl ? " ছবিটি AI-নির্মিত প্রতীকী চিত্র, ঘটনাস্থলের আসল ছবি নয়।" : "") + ")";
    const created = await fb(env, "POST", "posts", {
      title: draft.title, category: draft.category, description: body, imageUrl, status: "published",
      authorId: "ai-newsroom", authorName: "AR News ডেস্ক", createdAt: now, publishedAt: now, updatedAt: now,
      summary: draft.summary, seoTitle: draft.seoTitle, metaDescription: draft.metaDescription,
      keywords: draft.keywords, slug: draft.slug, aiGenerated: true, autoNews: true, eventDate: draft.eventDate || "", verificationStatus: v.verdict, // প্রকৃত (কোডে-যাচাই করা) অবস্থা; হার্ডকোড নয়
      sources: v.sources.filter((s) => /^https?:\/\//i.test(s.url)).slice(0, 10).map((s) => ({ title: s.title || "", url: s.url })),
    });
    postId = created && created.name;
    if (postId) { draft.postId = postId; draft.publishedAt = now; } else draft.reviewStatus = "pending_review";
  }
  await fb(env, "PATCH", "", { [`drafts/${id}`]: draft, [`newsroomState/seen/${seenKey}`]: now });
  return { ...rec, result: postId ? "published" : pass ? "draft_dry_run" : hasText ? "held_for_review" : "insufficient", draftId: id, postId, fails, image: !!imageUrl };
}

const NR_KEPT = ["published", "draft_dry_run", "held_for_review"];
const NR_ATTEMPT_COST = 37; // একটি প্রার্থী চেষ্টায় আনুমানিক সর্বোচ্চ অনুরোধ (লক-হার্টবিট ২টি ও কাজ-সংরক্ষণ ট্রানজাকশনসহ)। ফ্রি প্ল্যানে ৪৫ সীমায় পুনরায়-শুরুর ওভারহেড ~৬ ধরে ৪৩-এ মেলে — এর বেশি বাড়ালে ফ্রি প্ল্যানে কোনো চেষ্টাই চলবে না

async function nrFinish(env, cfg, job, today) {
  const results = job.results || [];
  const keptRes = results.find((r) => NR_KEPT.includes(r.result));
  // সবার আগে স্লটের চূড়ান্ত অবস্থা লিখি (ব্যর্থ হলে কাজ মুছি না, পরের রান আবার শেষ করবে)
  let slotNote = "";
  if (!job.manual && job.slotKey) {
    const tries = Number(job.tries || 1);
    // সাময়িক ব্যর্থতা: বিষয় বাছাই ব্যর্থ/খালি, বা কোনো প্রার্থীতে ত্রুটি (RSS/Gemini/Firebase) — আর কোনো খবরও মেলেনি
    const transient = job.kept === 0 && (!(job.pool || []).length || results.some((r) => r.result === "pick_failed" || r.result === "error"));
    if (transient && tries < NR_SLOT_TRIES) {
      await nrMarkSlot(env, job.slotKey, { status: "retry", tries, at: Date.now(), retryAt: Date.now() + NR_RETRY_WAIT, last: String((results.find((r) => r.error) || {}).error || "").slice(0, 120) });
      slotNote = ` — সাময়িক ব্যর্থতা, আবার চেষ্টা হবে (${tries}/${NR_SLOT_TRIES})`;
    } else {
      await nrMarkSlot(env, job.slotKey, { status: transient ? "failed" : "done", tries, kept: job.kept, at: Date.now() });
    }
  }
  const daily = (await fb(env, "GET", "newsroomState/daily").catch(() => null)) || {};
  const base = daily.date === today ? Number(daily.count || 0) : 0;
  await fb(env, "PUT", "newsroomState/daily", { date: today, count: base + job.kept }).catch(() => {});
  if (keptRes && keptRes.theme) await fb(env, "PUT", "newsroomState/rot", { last: keptRes.theme }).catch(() => {});
  const run = { at: Date.now(), date: today, manual: !!job.manual, slot: job.slot == null ? null : job.slot, dryRun: !cfg.autoPublish, cleaned: job.cleaned || 0, kept: job.kept, items: results.slice(0, 16) };
  await fb(env, "PUT", `newsroomRuns/${job.id}`, run).catch(() => {});
  await fb(env, "PUT", "newsroomState/job", null).catch(() => {});
  const pub = results.filter((r) => r.result === "published").length;
  const del = results.filter((r) => r.result === "discarded_weak_evidence").length;
  await flushStatus(env, { kind: "newsroom", ok: job.kept > 0, msg: `অটো নিউজ: ${job.kept}টি খবর পাওয়া গেছে (প্রকাশ ${pub}টি), ${del}টি যাচাইয়ে বাদ${job.kept ? "" : slotNote || " — স্লট বাদ"}${run.dryRun ? ", অটো-প্রকাশ বন্ধ" : ""}` });
  return { runId: job.id, ...run };
}

// ধাপ-ভিত্তিক রান: কাজ (job) Firebase-এ থাকে; সীমার কাছে এলে থেমে {pending:true} ফেরত দেয়, পরের cron-রান বা প্যানেলের কল চালিয়ে যায় (ফ্রি প্ল্যানে ঘন cron, যেমন প্রতি ১০ মিনিটে, দ্রুত শেষ করতে সাহায্য করে)।
// প্রতি স্লটে সর্বোচ্চ ১টি খবর; মানসম্মত ও যাচাইযোগ্য খবর না পেলে স্লটটি বাদ — জোর করে প্রকাশ হয় না।
async function runNewsroom(env, opts = {}) {
  if (SUBS_ACTIVE === 0) SUBS = 0; // অন্য রান চলতে থাকলে শূন্য করি না (গোনা বেশি ধরা নিরাপদ দিক)
  SUBS_ACTIVE++;
  try { return await runNewsroomCore(env, opts); } finally { SUBS_ACTIVE--; }
}
async function runNewsroomCore(env, opts = {}) {
  const t0 = Date.now();
  const today = dhakaDate();
  const cfg = nrCfg(await fb(env, "GET", "newsroomConfig"), env);
  // লক না নিয়েই দ্রুত বাদ: চলমান কাজ নেই এবং এখন স্লটও নয় (cron প্রতি ১০ মিনিটে এসে অযথা লক নেবে না)
  const peek = await fb(env, "GET", "newsroomState/job").catch(() => null);
  const peekLive = peek && t0 - Number(peek.startedAt || 0) <= 3 * 3600000;
  if (!opts.manual && !peekLive) {
    if (!cfg.enabled) return { skipped: "অটোমেশন বন্ধ" };
    if (nrDueSlot(cfg, nrDhakaMin(t0)) == null) return { skipped: "এখন নির্ধারিত স্লট নয়" };
  }
  // অ্যাটমিক লক: cron ও প্যানেল একসাথে এলে ঠিক একজন পায়; বাকিরা "ব্যস্ত" ফেরত পায়
  const owner = newOwner();
  if (!(await lockAcquire(env, NR_LOCK, owner))) return { busy: true, pending: true, runId: peek ? peek.id : null };
  try {
    return await nrLocked(env, opts, cfg, owner, t0, today);
  } finally {
    await lockRelease(env, NR_LOCK, owner);
  }
}

// কাজের অবস্থা সংরক্ষণ: ডাটাবেসে এখনো একই job.id থাকলেই লিখি (অন্য রান বদলে/মুছে দিলে অন্যের কাজ নষ্ট করি না)
async function nrSaveJob(env, job) {
  try { return (await fbTxn(env, "newsroomState/job", (c) => (c && c.id === job.id ? job : undefined))).committed; }
  catch (e) { return true; } // সাময়িক নেটওয়ার্ক-ত্রুটি: লকের হার্টবিট আলাদাভাবে ধরবে
}

async function nrLocked(env, opts, cfg, owner, t0, today) {
  // লক হাতে নিয়ে কাজের অবস্থা আবার পড়ি (এটাই নির্ভরযোগ্য)
  let job = await fb(env, "GET", "newsroomState/job").catch(() => null);
  if (job && t0 - Number(job.startedAt || 0) > 3 * 3600000) job = null; // বাসি কাজ বাদ

  const categories = env.CATEGORIES ? listFrom(env.CATEGORIES) : DEFAULT_CATEGORIES;
  if (!job) {
    let slotMin = null, slotKey = null, slotTries = 0;
    if (!opts.manual) {
      if (!cfg.enabled) return { skipped: "অটোমেশন বন্ধ" };
      slotMin = nrDueSlot(cfg, nrDhakaMin(t0));
      if (slotMin == null) return { skipped: "এখন নির্ধারিত স্লট নয়" };
      slotKey = `${today}-s${slotMin}`;
      // স্লট এখানে "সম্পন্ন" ধরা হয় না — শুধু এ পর্যন্ত কতবার চেষ্টা হয়েছে দেখি (সম্পন্ন চিহ্ন পড়ে nrFinish-এ, কাজ শেষে)। এই পড়া ব্যর্থ হলে রান থেমে যায়; cron আবার চেষ্টা করবে
      const st = await fb(env, "GET", `newsroomState/slots/${slotKey}`);
      if (nrSlotFinished(st)) return { skipped: "এই স্লট আগেই সম্পন্ন" };
      slotTries = st && st.status === "retry" ? Number(st.tries || 0) : 0;
      if (slotTries >= NR_SLOT_TRIES) { await nrMarkSlot(env, slotKey, { status: "failed", tries: slotTries, at: t0 }); return { skipped: `এই স্লটে ${slotTries}বার চেষ্টা হয়েছে — বাদ` }; }
      if (st && Number(st.retryAt) > t0) return { skipped: "এই স্লট পুনরায়-চেষ্টার অপেক্ষায়" };
    }
    const daily = (await fb(env, "GET", "newsroomState/daily").catch(() => null)) || {};
    const base = daily.date === today ? Number(daily.count || 0) : 0;
    if (base >= cfg.dailyMax && !opts.manual) {
      await nrMarkSlot(env, slotKey, { status: "done", note: "daily_limit", at: t0 });
      return { skipped: `আজকের সীমা (${cfg.dailyMax}টি) শেষ` };
    }
    // চেষ্টা গুনে রাখি (ক্র্যাশ হলেও অসীম পুনরাবৃত্তি হবে না) — তবুও স্লট "সম্পন্ন" নয়, "retry"
    if (slotKey) await nrMarkSlot(env, slotKey, { status: "retry", tries: slotTries + 1, at: t0, retryAt: t0 + NR_RETRY_WAIT });
    const cleaned = cfg.autoDelete ? await nrCleanup(env).catch(() => 0) : 0;
    const recent = Object.values((await fb(env, "GET", "newsroomRuns", undefined, 'orderBy="$key"&limitToLast=8&').catch(() => null)) || {})
      .flatMap((r) => (Array.isArray(r.items) ? r.items : []).map((i) => i.topic)).filter(Boolean);
    const results = [];
    let pool = [];
    if (opts.topic) {
      pool = [{ w: "one", k: "fresh", t: String(opts.topic).trim().slice(0, 200), theme: "" }];
    } else {
      const rot = (await fb(env, "GET", "newsroomState/rot").catch(() => null)) || {};
      let cands = [];
      try { cands = await nrPickTopics(env, cfg, rot, recent); }
      catch (e) {
        try { cands = await nrPickTopics(env, cfg, rot, recent); }
        catch (e2) { results.push({ result: "pick_failed", error: String((e2 && e2.message) || e2).slice(0, 200) }); }
      }
      pool = cands.map((x) => ({ w: "one", k: "fresh", t: x.topic, theme: x.theme, ev: x.eventDate || "" }));
    }
    job = { id: t0.toString(36) + Math.random().toString(36).slice(2, 6), owner, startedAt: t0, manual: !!opts.manual, slot: slotMin, slotKey, tries: slotTries + 1, base, cleaned, pool, idx: 0, kept: 0, got: [], results };
    await fb(env, "PUT", "newsroomState/job", job);
  }
  job.results = job.results || [];
  job.got = job.got || [];
  job.pool = job.pool || [];

  // একটি খবর না পেলে (সূত্র কম / যাচাই ব্যর্থ / পুরোনো ঘটনা) পরের প্রার্থী — সীমার কাছে এলে থামি
  const wants = new Set(job.pool.map((x) => x.w));
  let pending = false;
  while (job.idx < job.pool.length && job.got.length < wants.size) {
    const e = job.pool[job.idx];
    if (job.got.includes(e.w)) { job.idx += 1; continue; }
    if (!job.manual && Number(job.base || 0) + job.kept >= cfg.dailyMax) { job.results.push({ kind: e.k, topic: e.t, result: "daily_limit" }); break; }
    if (SUBS + NR_ATTEMPT_COST > nrLimit(env)) { pending = true; break; }
    // হার্টবিট: প্রতি চেষ্টার আগে লকের মেয়াদ বাড়াই; অন্য কেউ লক নিয়ে থাকলে এখানেই থামি
    if (!(await lockRenew(env, NR_LOCK, owner))) return { busy: true, pending: true, runId: job.id, lockLost: true };
    let r;
    try { r = await nrRunOne(env, cfg, e.k, e.t, job.id, categories, { theme: e.theme || "", slot: job.slot, eventDate: e.ev || "", owner }); }
    catch (err) { r = { kind: e.k, topic: e.t, theme: e.theme || "", result: "error", error: String((err && err.message) || err).slice(0, 200) }; }
    job.results.push(r);
    job.idx += 1;
    if (NR_KEPT.includes(r.result)) { job.kept += 1; job.got.push(e.w); }
    if (!(await nrSaveJob(env, job))) return { busy: true, pending: true, runId: job.id, lockLost: true };
  }
  if (pending) {
    if (!(await nrSaveJob(env, job))) return { busy: true, pending: true, runId: job.id, lockLost: true };
    return { pending: true, runId: job.id, kept: job.kept, tried: job.results.length };
  }
  // শেষ ধাপের আগে আবার নিশ্চিত হই যে লক আমারই (নইলে অন্য রানের ফল মুছে দিতে পারি)
  if (!(await lockRenew(env, NR_LOCK, owner))) return { busy: true, pending: true, runId: job.id, lockLost: true };
  return nrFinish(env, cfg, job, today);
}

// অ্যাডমিন প্যানেলের জন্য: সেটিং পড়া/বদলানো/ম্যানুয়াল রান/মনিটরিং/ইতিহাস
async function nrHandle(env, input) {
  const action = String(input.action || "get");
  if (action === "set") {
    const patch = {};
    for (const k of ["enabled", "autoPublish", "autoDelete", "trustedOne"]) if (typeof input[k] === "boolean") patch[k] = input[k];
    if (input.intervalHours !== undefined && [1, 2].includes(Number(input.intervalHours))) patch.intervalHours = Number(input.intervalHours);
    for (const k of ["startMin", "endMin"]) {
      const n = Number(input[k]);
      if (input[k] !== undefined && input[k] !== "" && Number.isInteger(n) && n >= 0 && n <= 1439) patch[k] = n;
    }
    if ([4, 8, 12, 16, 24].includes(Number(input.dailyMax))) patch.dailyMax = Number(input.dailyMax);
    if ([1, 2, 3].includes(Number(input.minSources))) patch.minSources = Number(input.minSources);
    if (input.writer === "workers" || input.writer === "gemini") patch.writer = input.writer;
    if (Array.isArray(input.themes)) {
      const seen = new Set(), list = [];
      for (const x of input.themes) if (x && NR_THEME_KEYS.includes(x.key) && !seen.has(x.key)) { seen.add(x.key); list.push({ key: x.key, enabled: x.enabled !== false }); }
      if (list.length) patch.themes = list;
    }
    if (Object.keys(patch).length) {
      const cur = nrCfg(await fb(env, "GET", "newsroomConfig"), env);
      const s = patch.startMin !== undefined ? patch.startMin : cur.startMin, e = patch.endMin !== undefined ? patch.endMin : cur.endMin;
      if (e < s) throw new Error("শেষের সময় শুরুর সময়ের পরে হতে হবে");
      await fb(env, "PATCH", "newsroomConfig", patch);
    }
  }
  if (action === "run") {
    const out = await runNewsroom(env, { manual: true, topic: input.topic, kind: input.kind });
    return { ...out, config: nrCfg(await fb(env, "GET", "newsroomConfig"), env) };
  }
  if (action === "history") {
    const runsObj = (await fb(env, "GET", "newsroomRuns", undefined, 'orderBy="$key"&limitToLast=40&').catch(() => null)) || {};
    return { runs: Object.keys(runsObj).sort().reverse().map((k) => ({ id: k, ...runsObj[k] })) };
  }
  const cfg = nrCfg(await fb(env, "GET", "newsroomConfig"), env);
  const runsObj = (await fb(env, "GET", "newsroomRuns", undefined, 'orderBy="$key"&limitToLast=5&').catch(() => null)) || {};
  const runs = Object.keys(runsObj).sort().reverse().map((k) => ({ id: k, ...runsObj[k] }));
  // মনিটরিং: পরবর্তী স্লট, পরবর্তী ক্যাটাগরি, চলমান কাজ, সর্বশেষ প্রকাশিত, আজকের স্লট
  const today = dhakaDate(), nowMin = nrDhakaMin(Date.now());
  const slots = nrSlots(cfg);
  const doneObj = (await fb(env, "GET", "newsroomState/slots").catch(() => null)) || {};
  const rot = (await fb(env, "GET", "newsroomState/rot").catch(() => null)) || {};
  const job = await fb(env, "GET", "newsroomState/job").catch(() => null);
  const drafts = (await fb(env, "GET", "drafts", undefined, 'orderBy="$key"&limitToLast=60&').catch(() => null)) || {};
  const lastPub = Object.values(drafts).filter((d) => d && d.auto && d.reviewStatus === "approved" && d.publishedAt).sort((a, b) => b.publishedAt - a.publishedAt)[0];
  const order = nrThemeOrder(cfg, rot);
  const next = slots.find((m) => m > nowMin);
  const monitor = {
    now: nowMin, nextSlot: cfg.enabled ? (next !== undefined ? next : null) : null, nextTomorrow: cfg.enabled && next === undefined && slots.length ? slots[0] : null,
    nextTheme: order[0] ? order[0].key : null, lastTheme: rot.last || null,
    slotsToday: slots.map((m) => { const st = doneObj[`${today}-s${m}`]; return { m, done: nrSlotFinished(st), retry: !!st && st.status === "retry", tries: st && st.tries ? Number(st.tries) : 0 }; }),
    job: job ? { idx: Number(job.idx || 0), total: (job.pool || []).length, theme: ((job.pool || [])[Number(job.idx || 0)] || {}).theme || "", slot: job.slot == null ? null : job.slot } : null,
    lastPublished: lastPub ? { title: lastPub.title, at: lastPub.publishedAt, category: lastPub.category, theme: lastPub.theme || "" } : null,
  };
  return { config: cfg, runs, monitor, themeInfo: NR_THEMES.map((x) => ({ key: x.key, bn: x.bn, en: x.en })), caps: { workersAi: !!(env.AI && env.AI_MODEL), image: !!(env.AI && env.IMGBB_API_KEY) } };
}

// =====================================================================
// পুশ নোটিফিকেশন (Firebase Cloud Messaging, HTTP v1)
// সার্ভিস অ্যাকাউন্ট = আগের FIREBASE_SA সিক্রেট (নতুন কোনো সিক্রেট লাগে না)।
//  ১) নতুন খবর  → topic "news"            (cron: runPush → pushNewPosts)
//  ২) সাপোর্ট রিপ্লাই → ওই ইউজারের টোকেন   (cron: runPush → pushSupportReplies)
//  ৩) মন্তব্যের উত্তর → ওই ইউজারের টোকেন    (অ্যাপ/ওয়েব POST /api/push/reply ডাকে)
// টোকেন থাকে users/{uid}/fcmTokens/{token} = সময়
// অবস্থা থাকে pushState/… (ডুপ্লিকেট ঠেকাতে)
// =====================================================================
const PUSH_CHANNEL = "high_importance_channel";
const PUSH_WINDOW_MS = 48 * 3600 * 1000; // এর চেয়ে পুরোনো পোস্টে পুশ যাবে না
const PUSH_MAX_PER_RUN = 3;
const trim = (s, n) => {
  s = String(s || "").replace(/\s+/g, " ").trim();
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
};

function fcmProject(env) {
  try { return JSON.parse(env.FIREBASE_SA).project_id || "ar-news-ai"; } catch (e) { return "ar-news-ai"; }
}

// একটা FCM মেসেজ পাঠায়। ফেরত: { ok, dead } — dead=true মানে টোকেনটা আর বৈধ নয়
async function fcmSend(env, target, notification, data) {
  const t = await fbToken(env);
  const message = {
    ...target, // { topic } বা { token }
    notification: { title: notification.title, body: notification.body },
    data: Object.fromEntries(Object.entries(data || {}).map(([k, v]) => [k, String(v)])),
    android: { priority: "HIGH", notification: { channel_id: PUSH_CHANNEL } },
  };
  if (notification.image && /^https:\/\//i.test(notification.image) && notification.image.length <= 1500) {
    message.notification.image = notification.image;
  }
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${fcmProject(env)}/messages:send`, {
    method: "POST",
    headers: { authorization: `Bearer ${t}`, "content-type": "application/json" },
    body: JSON.stringify({ message }),
  });
  if (res.ok) return { ok: true };
  let txt = "";
  try { txt = await res.text(); } catch (e) {}
  const dead = res.status === 404 || /UNREGISTERED/.test(txt);
  return { ok: false, dead, status: res.status, error: txt.slice(0, 300) };
}

// একজন ইউজারের সব টোকেনে পাঠায়; মৃত টোকেন মুছে ফেলে। ফেরত: সফল সংখ্যা
async function pushToUser(env, uid, notification, data) {
  const tokens = (await fb(env, "GET", `users/${encodeURIComponent(uid)}/fcmTokens`)) || {};
  let sent = 0;
  for (const tok of Object.keys(tokens).slice(0, 8)) {
    const r = await fcmSend(env, { token: tok }, notification, data);
    if (r.ok) sent++;
    else if (r.dead) await fb(env, "DELETE", `users/${encodeURIComponent(uid)}/fcmTokens/${encodeURIComponent(tok)}`).catch(() => {});
  }
  return sent;
}

async function pushNewPosts(env) {
  const now = Date.now();
  const st = (await fb(env, "GET", "pushState")) || {};
  const sent = st.sent || {};
  const q = `orderBy=${encodeURIComponent('"createdAt"')}&startAt=${now - PUSH_WINDOW_MS}&`;
  const posts = (await fb(env, "GET", "posts", undefined, q)) || {};
  const list = Object.entries(posts)
    .filter(([id, p]) => isPublished(p))
    .sort((a, b) => Number(a[1].createdAt || 0) - Number(b[1].createdAt || 0));

  const updates = {};
  // প্রথমবার: পুরোনো পোস্টে পুশ না পাঠিয়ে শুধু "পাঠানো" ধরে রাখি
  if (!st.init) {
    for (const [id] of list) updates[`pushState/sent/${id}`] = now;
    updates["pushState/init"] = now;
    await fb(env, "PATCH", "", updates);
    return { init: true, marked: list.length };
  }

  // পুরোনো এন্ট্রি ছাঁটাই (৭ দিনের বেশি)
  for (const [id, at] of Object.entries(sent)) if (now - Number(at) > 7 * 86400000) updates[`pushState/sent/${id}`] = null;

  const fresh = list.filter(([id]) => !sent[id]);
  let sentCount = 0;
  // অনেকগুলো একসাথে হলে শুধু সবচেয়ে নতুন কয়েকটা পাঠাই, বাকিগুলো "পাঠানো" ধরি
  const toSend = fresh.slice(-PUSH_MAX_PER_RUN);
  for (const [id] of fresh) if (!toSend.some(([x]) => x === id)) updates[`pushState/sent/${id}`] = now;

  for (const [id, p] of toSend) {
    // এক রানে একবারই — যে আগে "ক্লেইম" করতে পারে সে-ই পাঠায়
    const claim = await fbTxn(env, `pushState/sent/${id}`, (cur) => (cur ? undefined : now));
    if (!claim.committed) continue;
    const r = await fcmSend(
      env,
      { topic: "news" },
      { title: "নতুন খবর", body: trim(p.title, 140), image: p.imageUrl },
      { type: "new_post", postId: id, category: p.category || "" }
    );
    if (r.ok) sentCount++;
    else {
      updates[`pushState/sent/${id}`] = null; // পরের রানে আবার চেষ্টা
      updates["pushState/lastError"] = { at: now, status: r.status || 0, msg: r.error || "" };
    }
  }
  if (Object.keys(updates).length) await fb(env, "PATCH", "", updates);
  return { sent: sentCount, fresh: fresh.length };
}

async function pushSupportReplies(env) {
  const now = Date.now();
  const st = (await fb(env, "GET", "pushState")) || {};
  if (!st.supportSince) {
    await fb(env, "PATCH", "", { "pushState/supportSince": now });
    return { init: true };
  }
  const since = Number(st.supportSince) - 60000;
  const q = `orderBy=${encodeURIComponent('"meta/lastMessageAt"')}&startAt=${since}&`;
  const chats = (await fb(env, "GET", "chats", undefined, q)) || {};
  let sent = 0;
  for (const [uid, c] of Object.entries(chats)) {
    const m = (c && c.meta) || {};
    const at = Number(m.lastMessageAt || 0);
    if (m.lastSender !== "admin" || !at) continue;
    const claim = await fbTxn(env, `pushState/support/${uid}`, (cur) => (Number(cur || 0) >= at ? undefined : at));
    if (!claim.committed) continue;
    sent += await pushToUser(env, uid, { title: "সাপোর্ট থেকে উত্তর এসেছে", body: trim(m.lastMessage, 140) }, { type: "support" });
  }
  await fb(env, "PATCH", "", { "pushState/supportSince": now });
  return { sent };
}

async function runPush(env) {
  if (!env.FIREBASE_SA) return;
  try { await pushNewPosts(env); } catch (e) { await fb(env, "PATCH", "", { "pushState/lastError": { at: Date.now(), msg: "posts: " + String((e && e.message) || e).slice(0, 200) } }).catch(() => {}); }
  try { await pushSupportReplies(env); } catch (e) { await fb(env, "PATCH", "", { "pushState/lastError": { at: Date.now(), msg: "support: " + String((e && e.message) || e).slice(0, 200) } }).catch(() => {}); }
}

// লগইন করা যেকোনো ইউজারের টোকেন যাচাই (অ্যাডমিন হওয়া জরুরি নয়)
const verifyUser = (request, env) => lookupUser(request, env);

// POST /api/push/reply  { toUid, notifId }  — রিপ্লাইয়ের নোটিফিকেশন লেখার পর ক্লায়েন্ট ডাকে
async function handlePush(request, env, url) {
  if (request.method !== "POST") return jsonRes({ error: "POST ব্যবহার করুন" }, 405);
  if (!env.FIREBASE_SA) return jsonRes({ error: "FIREBASE_SA সেট করা নেই" }, 500);
  if (url.pathname !== "/api/push/reply") return jsonRes({ error: "অজানা পথ" }, 404);
  const pre = await rateLimit(env, request, "push-ip", 60, 60);
  if (pre) return pre;
  const me = await verifyUser(request, env);
  if (!me) return jsonRes({ error: "লগইন দরকার" }, 401);
  const rl = await rateLimit(env, request, "push-uid", 20, 60, me.localId);
  if (rl) return rl;

  let body = {};
  try { body = await readJson(request, 2048); } catch (e) { return jsonRes({ error: safeMsg(e) }, e.status || 400); }
  const toUid = String(body.toUid || "");
  const notifId = String(body.notifId || "");
  if (!/^[\w-]+$/.test(toUid) || !/^[\w-]+$/.test(notifId)) return jsonRes({ error: "ভুল তথ্য" }, 400);

  const path = `users/${toUid}/notifications/${notifId}`;
  const n = await fb(env, "GET", path);
  const now = Date.now();
  if (!n || n.type !== "reply" || n.fromUid !== me.localId || n.pushedAt) return jsonRes({ ok: true, skipped: true });
  if (now - Number(n.createdAt || 0) > 10 * 60000) return jsonRes({ ok: true, skipped: "old" });

  const claim = await fbTxn(env, `${path}/pushedAt`, (cur) => (cur ? undefined : now));
  if (!claim.committed) return jsonRes({ ok: true, skipped: true });

  const sent = await pushToUser(
    env,
    toUid,
    { title: `${trim(n.fromName || "কেউ", 40)} আপনার মন্তব্যের উত্তর দিয়েছেন`, body: `“${trim(n.text, 120)}”` },
    { type: "reply", postId: n.postId || "", commentId: n.commentId || "" }
  );
  return jsonRes({ ok: true, sent });
}


// ============================================================
// SEO: robots.txt, sitemap.xml, news-sitemap.xml, rss.xml + সিকিউরিটি হেডার + ক্যানোনিকাল রিডাইরেক্ট
// ============================================================
const XML_TYPE = "application/xml; charset=UTF-8";

async function fbPublic(query) {
  const res = await fetch(`${DB}/posts.json?${query}`, { cf: { cacheTtl: 0 } });
  if (!res.ok) throw new Error("db " + res.status);
  return (await res.json()) || {};
}
const byCreated = (extra) => `orderBy=${encodeURIComponent('"createdAt"')}${extra}`;
const pubItems = (o) => Object.entries(o).filter(([id, p]) => /^[\w-]+$/.test(id) && isPublished(p)).map(([id, p]) => ({ id, p }));

// সর্বশেষ কয়েকটি প্রকাশিত পোস্ট (Related ও ফিডের noscript লিংকের জন্য)
async function recentPosts(limit) {
  const o = await fbPublic(byCreated(`&limitToLast=${limit}`));
  return pubItems(o)
    .map((r) => ({ ...r, c: core.publishedMs(r.p), t: core.modifiedMs(r.p) }))
    .sort((a, b) => b.c - a.c);
}

// সব প্রকাশিত পোস্ট — ১০০০টির পাতায় পাতায় (আগের ১০০০-সীমা নেই)। সর্বোচ্চ ৬০ পাতা = ৬০,০০০ (সাইটম্যাপের ৫০,০০০ সীমা seo-xml.mjs-এ কাটা হয়)।
async function allPublished() {
  const PAGE = 1000;
  const seen = new Map();
  let endAt = null;
  for (let i = 0; i < 60; i++) {
    const o = await fbPublic(byCreated(`&limitToLast=${PAGE}` + (endAt !== null ? `&endAt=${endAt}` : "")));
    const entries = Object.entries(o);
    let added = 0, minC = Infinity, missing = false;
    for (const [id, p] of entries) {
      if (!seen.has(id)) { seen.set(id, p); added++; }
      const c = Number(p && p.createdAt);
      if (c > 0) minC = Math.min(minC, c); else missing = true;
    }
    if (entries.length < PAGE || !added || missing || !isFinite(minC)) break;
    endAt = minC;
  }
  return pubItems(Object.fromEntries(seen));
}

// শেষ ৪৮ ঘণ্টার (নিরাপদ মার্জিনসহ ৭ দিনের createdAt-জানালা থেকে বেছে) প্রকাশিত পোস্ট — ২০০-সীমা নেই; সর্বোচ্চ ১০০০ (Google News-এর সীমা)
async function newsWindowPosts() {
  const since = Date.now() - NEWS_WINDOW_MS - 7 * 86400000;
  return pubItems(await fbPublic(byCreated(`&startAt=${since}&limitToLast=1000`)));
}

async function buildSeoFile(kind) {
  if (kind === "sitemap") return { type: XML_TYPE, body: sitemapXml(await allPublished()) };
  if (kind === "news") return { type: XML_TYPE, body: newsSitemapXml(await newsWindowPosts()) };
  return { type: "application/rss+xml; charset=UTF-8", body: rssXml(pubItems(await fbPublic(byCreated("&limitToLast=60")))) };
}

const SEO_TTL = { sitemap: 600, news: 300, rss: 600 };
async function seoFileResponse(kind, ctx, env) {
  const cache = caches.default;
  const key = new Request(`${SITE}/__seo/${kind}`);
  const hit = await cache.match(key);
  if (hit) return hit;
  try {
    const f = await buildSeoFile(kind);
    const res = new Response(f.body, { headers: { "content-type": f.type, "cache-control": `public, max-age=${SEO_TTL[kind]}, s-maxage=${SEO_TTL[kind]}` } });
    ctx.waitUntil(cache.put(key, res.clone()));
    return res;
  } catch (e) {
    console.error("seo build failed", kind, safeMsg(e));
    // সাইটম্যাপের জন্য সর্বশেষ স্ট্যাটিক-বিল্ডের ফলব্যাক কপি (GitHub Actions বানায়); নইলে ক্যাশহীন ৫০৩ — বট পরে আবার চেষ্টা করবে
    if (kind === "sitemap" && env && env.ASSETS) {
      try {
        const fb2 = await env.ASSETS.fetch(new Request(`${SITE}/sitemap.fallback.xml`));
        if (fb2.ok) return new Response(fb2.body, { headers: { "content-type": XML_TYPE, "cache-control": "public, max-age=300" } });
      } catch (e2) { /* ৫০৩ */ }
    }
    return noCache(new Response("temporarily unavailable", { headers: { "content-type": "text/plain; charset=UTF-8" } }), 503);
  }
}

// CSP: নিচের "enforced" অংশ নিরাপদ ও সাইট না ভেঙে চালু; পূর্ণ allow-list আগে Report-Only-তে (ব্রাউজার-কনসোলে দেখে, ভাঙা কিছু না পেলে enforce করুন — docs/SECURITY.md)
const CSP_ENFORCED = "object-src 'none'; base-uri 'self'; frame-ancestors 'self'";
const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://www.gstatic.com https://www.googletagmanager.com https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.google.com https://fundingchoicesmessages.google.com https://*.adtrafficquality.google https://apis.google.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https://*.firebaseio.com wss://*.firebaseio.com https://*.googleapis.com https://*.google-analytics.com https://*.analytics.google.com https://*.googlesyndication.com https://fundingchoicesmessages.google.com https://*.adtrafficquality.google https://api.mymemory.translated.net https://api.github.com",
  "frame-src 'self' https://ar-news-ai.firebaseapp.com https://accounts.google.com https://*.googlesyndication.com https://googleads.g.doubleclick.net https://*.google.com",
  "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'",
].join("; ");

function withSecurityHeaders(res) {
  const h = new Headers(res.headers);
  if (!h.has("strict-transport-security")) h.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  h.set("x-content-type-options", "nosniff");
  h.set("referrer-policy", "strict-origin-when-cross-origin");
  h.set("permissions-policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()");
  h.set("x-frame-options", "SAMEORIGIN");
  h.set("cross-origin-opener-policy", "same-origin-allow-popups"); // Google লগইন পপআপের জন্য
  if (/text\/html/i.test(h.get("content-type") || "")) {
    h.set("content-security-policy", CSP_ENFORCED);
    h.set("content-security-policy-report-only", CSP_REPORT_ONLY);
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

// feed.html-এর <noscript id="seo-latest">-এ সর্বশেষ খবরের লিংক বসাই (ক্রলারের জন্য সাধারণ <a> লিংক; সবার জন্য একই)
async function injectLatest(res) {
  try {
    const list = (await recentPosts(30)).slice(0, 20);
    if (!list.length) return res;
    const html = `<h2>সর্বশেষ খবর</h2><ul>${list.map((r) => `<li><a href="/news/${r.id}.html">${esc(r.p.title)}</a></li>`).join("")}</ul>`;
    return new HTMLRewriter().on("noscript#seo-latest", { element(el) { el.setInnerContent(html, { html: true }); } }).transform(res);
  } catch (e) {
    return res;
  }
}

const worker = {
  // cron প্রতি ১৫ মিনিটে জাগে (wrangler.jsonc); নিউজরুম নিজে অ্যাডমিন-নির্ধারিত ঢাকা-সময়ের স্লট মিলিয়ে কাজ করে।
  // ব্যর্থতা এখন নিঃশব্দে গিলে ফেলা হয় না: aiStatus/log (অ্যাডমিন প্যানেলে দেখা যায়) ও Cloudflare লগে লেখা হয়।
  async scheduled(event, env, ctx) {
    const fail = (kind) => (e) => {
      const msg = safeMsg(e);
      console.error(`cron ${kind} failed:`, msg);
      return flushStatus(env, { kind, ok: false, msg: "ক্রন ব্যর্থ", error: msg }).catch(() => {});
    };
    ctx.waitUntil(runPush(env).catch(fail("push"))); // পুশ নোটিফিকেশন (নতুন খবর + সাপোর্ট রিপ্লাই)
    ctx.waitUntil(runNewsroom(env).catch(fail("newsroom")));
    // দিনে একবার (ঢাকা ০৩:০০–০৩:১৪) পুরোনো অডিট-এন্ট্রি ছাঁটাই
    const m = nrDhakaMin(Date.now());
    if (env.FIREBASE_SA && m >= 180 && m < 195) ctx.waitUntil(pruneAudit(env).catch(fail("audit-prune")));
  },

  async fetch(request, env, ctx) {
    let res;
    try {
      res = await worker.route(request, env, ctx);
    } catch (e) {
      console.error("unhandled", safeMsg(e));
      res = noCache(new Response("সাময়িক সমস্যা, কিছুক্ষণ পর আবার চেষ্টা করুন।", { headers: { "content-type": "text/plain; charset=UTF-8" } }), 500);
    }
    return withSecurityHeaders(res);
  },

  async route(request, env, ctx) {
    const url = new URL(request.url);

    // www → apex (301)
    if (url.hostname === "www.arnews.info") return Response.redirect(`${SITE}${url.pathname}${url.search}`, 301);

    // ক্যানোনিকাল রিডাইরেক্ট
    if (url.pathname === "/index.html") return Response.redirect(`${SITE}/${url.search}`, 301);
    if (url.pathname === "/feed") return Response.redirect(`${SITE}/feed.html${url.search}`, 301);
    const nm = url.pathname.match(/^\/news\/([\w-]+)\/?$/);
    if (nm) return Response.redirect(`${SITE}/news/${nm[1]}.html`, 301);

    // SEO ফাইল — লাইভ (Worker-ই একমাত্র মালিক; wrangler run_worker_first-এ আছে)
    if (request.method === "GET" || request.method === "HEAD") {
      if (url.pathname === "/robots.txt") return new Response(robotsTxt(), { headers: { "content-type": "text/plain; charset=UTF-8", "cache-control": "public, max-age=3600" } });
      if (url.pathname === "/sitemap.xml") return seoFileResponse("sitemap", ctx, env);
      if (url.pathname === "/news-sitemap.xml") return seoFileResponse("news", ctx, env);
      if (url.pathname === "/rss.xml") return seoFileResponse("rss", ctx, env);
    }

    // পুশ নোটিফিকেশন API (লগইন করা ইউজার)
    if (url.pathname.startsWith("/api/push/")) {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request) });
      return withCors(request, await handlePush(request, env, url));
    }

    // বিজ্ঞাপনদাতার আপলোড/ট্র্যাকিং (লগইন লাগে না; রেট-লিমিটেড)
    if (url.pathname.startsWith("/api/ad/")) {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request) });
      return withCors(request, await handleAd(request, env, url));
    }

    // AI অ্যাডমিন API (লগইন করা অ্যাডমিন ছাড়া কাজ করে না)
    if (url.pathname.startsWith("/api/ai/")) {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request) });
      return withCors(request, await handleAI(request, env, url, ctx));
    }
    if (url.pathname.startsWith("/api/")) return jsonRes({ error: "পাওয়া যায়নি" }, 404);

    // পুরোনো শেয়ার লিংক: /feed.html?post=ID → আসল নিউজ পেজে (301)
    const postId = url.pathname === "/feed.html" ? url.searchParams.get("post") : null;
    if (postId && /^[\w-]+$/.test(postId)) {
      return Response.redirect(`${SITE}/news/${postId}.html`, 301);
    }

    if (url.pathname === "/feed.html" && request.method === "GET") return injectLatest(await env.ASSETS.fetch(request));

    // /news/ID  বা  /news/ID.html — সবার জন্য একই
    const m = url.pathname.match(/^\/news\/([\w-]+?)(?:\.html)?\/?$/);
    if (m) {
      const res = await env.ASSETS.fetch(request);
      if (res.status !== 404) return res;
      // স্ট্যাটিক ফাইল নেই (নতুন পোস্ট) → Firebase থেকে সাথে সাথে পেজ বানাই (একই শেয়ার্ড টেমপ্লেট)
      try {
        const post = await getPost(m[1]);
        if (post) {
          let related = "";
          try { related = relatedHTML(m[1], post, (await recentPosts(24)).map((r) => [r.id, r.p])); } catch (e) { /* Related ছাড়াই চলবে */ }
          return htmlResponse(pageHTML(m[1], post, related));
        }
        return noCache(res, 404); // সত্যিই নেই (বা অপ্রকাশিত) — ক্যাশ ছাড়া ৪০৪
      } catch (e) {
        // Firebase সাময়িক সমস্যা: ৪০৪ নয়, ক্যাশহীন ৫০৩ — ব্রাউজার/বট পরে আবার চেষ্টা করবে
        return noCache(new Response("সাময়িক সমস্যা, কিছুক্ষণ পর আবার চেষ্টা করুন।", { headers: { "content-type": "text/plain; charset=UTF-8" } }), 503);
      }
    }

    return env.ASSETS.fetch(request);
  },
};

export default worker;
