// AR News — Cloudflare Worker (স্ট্যাটিক অ্যাসেটসহ একই "ar-news" Worker প্রজেক্টে চলে)
// নীতি: মানুষ ও গুগল-সহ সব বট একই কন্টেন্ট পায় — কোনো ইউজার-এজেন্ট ভিত্তিক আলাদা আচরণ নেই (ক্লোকিং নয়)
// ১) /news/ID.html — ফাইল থাকলে সেটাই; না থাকলে (নতুন পোস্ট) Firebase থেকে একই টেমপ্লেটে বানিয়ে দেয়
// ২) পুরোনো /feed.html?post=ID লিংক — স্থায়ী (301) রিডাইরেক্ট /news/ID.html-এ, সবার জন্য
// ৩) বাকি সবকিছু env.ASSETS (আপনার সাইটের ফাইল) থেকে যায়

const SITE = "https://arnews.info";
const DB = "https://ar-news-ai-default-rtdb.firebaseio.com";

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const isPublished = (p) => p && (p.status === "published" || p.published === true);

const fmtDate = (ms) =>
  new Intl.DateTimeFormat("bn-BD", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Dhaka",
  }).format(new Date(Number(ms)));

async function getPost(id) {
  if (!/^[\w-]+$/.test(id)) return null;
  const res = await fetch(`${DB}/posts/${id}.json`);
  if (!res.ok) return null;
  const p = await res.json();
  return isPublished(p) ? p : null;
}

function pageHTML(id, p, related = "") {
  const url = `${SITE}/news/${id}.html`;
  const title = p.title || "AR News";
  const body = p.description || p.body || "";
  const desc = body.replace(/\s+/g, " ").trim().slice(0, 160);
  const img = p.imageUrl || `${SITE}/logo.png`;
  const published = p.createdAt ? new Date(Number(p.createdAt)).toISOString() : undefined;
  const modified = p.updatedAt ? new Date(Number(p.updatedAt)).toISOString() : published;
  const category = p.category || "সাধারণ";
  const author = p.authorName || "AR News";

  // তথ্যসূত্র ও যাচাইয়ের লিংক (এআই-সহায়তার খবরে পোস্টের সাথে সংরক্ষিত sources থেকে)
  const srcList = (Array.isArray(p.sources) ? p.sources : Object.values(p.sources || {}))
    .filter((x) => x && /^https?:\/\//i.test(String(x.url || "")))
    .slice(0, 10);
  const sourcesHtml = srcList.length
    ? `<section class="src-list" style="margin:20px 0 6px;font-size:14px;line-height:1.8"><h2 style="font-size:15px;margin:0 0 6px">তথ্যসূত্র ও যাচাইয়ের লিংক</h2><ul style="margin:0;padding-left:18px">` +
      srcList.map((x) => `<li><a href="${esc(x.url)}" target="_blank" rel="nofollow noopener noreferrer">${esc(x.title || x.url)}</a></li>`).join("") +
      `</ul></section>`
    : "";

  const ld = {
    "@context": "https://schema.org",
    "@type": "NewsArticle",
    headline: title.slice(0, 110),
    description: desc,
    image: [img],
    datePublished: published,
    dateModified: modified,
    author: { "@type": "Organization", name: author },
    publisher: {
      "@type": "Organization",
      name: "AR News",
      logo: { "@type": "ImageObject", url: `${SITE}/logo.png` },
    },
    mainEntityOfPage: url,
  };

  return `<!DOCTYPE html>
<html lang="bn">
<head>
<meta charset="UTF-8">
<script>
(function(){try{var t=localStorage.getItem("ar-theme");if(t==="dark"||t==="light")document.documentElement.setAttribute("data-theme",t);var i=parseInt(localStorage.getItem("ar-fontsize-idx"),10),F=[14,15.5,17,18.5,20];if(i>=0&&i<F.length)document.documentElement.style.setProperty("--article-font-size",F[i]+"px");}catch(e){}})();
</script>
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>${esc(title)} | AR News</title>
<meta name="description" content="${esc(desc)}">
<meta name="robots" content="index, follow, max-image-preview:large">
<link rel="canonical" href="${esc(url)}">
<link rel="icon" href="/logo.png">
<meta property="og:type" content="article">
<meta property="og:site_name" content="AR News">
<meta property="og:locale" content="bn_BD">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(img)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${esc(img)}">
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Tiro+Bangla&family=Hind+Siliguri:wght@400;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/news-actions.css?v=20261025">
</head>
<body>
<div class="detail-top">
  <a class="detail-back" href="/feed.html" aria-label="ফিরে যান">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
  </a>
  <span>Full Story</span>
</div>
<main class="detail-body">
  <article>
    ${p.imageUrl ? `<img class="cover" src="${esc(p.imageUrl)}" alt="${esc(title)}" onerror="this.remove()">` : ""}
    <div id="post-actions-mount"></div>
    <div class="post-meta"><span class="dot"></span><span>${esc(category)}</span><span>·</span><span class="date">${p.createdAt ? esc(fmtDate(p.createdAt)) : ""}</span></div>
    <h1 id="detail-title">${esc(title)}</h1>
    <p class="body-text" id="detail-text">${esc(body)}</p>
    ${sourcesHtml}
    <div class="author">Posted by: <strong>${esc(author)}</strong></div>
  </article>
  ${related}
</main>
<footer class="site-foot">
  <a href="/about.html">About Us</a>
  <a href="/contact.html">Contact Us</a>
  <a href="/privacy.html">Privacy Policy</a>
</footer>
<script src="/news-actions.js?v=20261025" data-post-id="${esc(id)}" defer></script>
</body>
</html>
`;
}

function htmlResponse(html) {
  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=UTF-8",
      "cache-control": "public, max-age=300",
    },
  });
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

// Firebase লগইন টোকেন যাচাই + অ্যাডমিন UID তালিকায় আছে কি না
async function requireAdmin(request, env) {
  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token || !env.FIREBASE_API_KEY) return null;
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${env.FIREBASE_API_KEY}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idToken: token }),
    }
  );
  if (!res.ok) return null;
  const data = await res.json();
  const u = data.users && data.users[0];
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

// লিংক থেকে সাদামাটা লেখা বের করা
async function textFromUrl(u) {
  if (!/^https?:\/\//i.test(u)) throw new Error("লিংক সঠিক নয়");
  const res = await fetch(u, { headers: { "user-agent": "Mozilla/5.0 ARNewsBot" }, redirect: "follow" });
  if (!res.ok) throw new Error("লিংকটি খোলা যায়নি");
  const html = await res.text();
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 12000);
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
async function pageText(u) {
  try {
    const res = await fetch(u, {
      headers: { "user-agent": "Mozilla/5.0 ARNewsBot" },
      redirect: "follow",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return "";
    let host = "";
    try { host = new URL(res.url).hostname; } catch (e) { /* ignore */ }
    if (/(^|\.)google\.com$/.test(host)) return ""; // গুগল-নিউজের মাঝের পেজ — আসল লেখা নয়
    const html = await res.text();
    const paras = [...html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
      .map((m) => m[1].replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim())
      .filter((t) => t.length > 40);
    const t = paras.join("\n").slice(0, 3500);
    return t.length >= 300 ? t : "";
  } catch (e) {
    return "";
  }
}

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

// items: [{name, title, url}] → {headlines (নম্বরসহ), pages, outlets}
async function gatherEvidence(items, maxPages = 4) {
  // সরাসরি লিংক (Bing ইত্যাদি) আগে; Google News র‍্যাপার পরে
  const ordered = items.slice(0, 12).sort((a, b) => Number(isGNews(a.url)) - Number(isGNews(b.url)));
  const all = ordered.map((it, i) => ({ ...it, n: i + 1 }));
  const seen = new Set();
  const uniq = [];
  for (const it of all) {
    const k = it.name || it.url;
    if (seen.has(k)) continue;
    seen.add(k);
    uniq.push(it);
  }
  const pages = (
    await Promise.all(
      uniq.slice(0, maxPages).map(async (it) => {
        if (isGNews(it.url)) {
          const real = await resolveGNews(it.url);
          if (!real) return { ...it, text: "" };
          it.url = real; // শিরোনামের তালিকা ও সংরক্ষিত সূত্রেও আসল লিংক যাবে
        }
        return { ...it, text: await pageText(it.url) };
      })
    )
  ).filter((p) => p.text);
  return { headlines: all, pages, outlets: uniq.length };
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
      scope: "https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email",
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
    if (title && link) items.push({ title, link, outlet: pick(b, "source"), time: isNaN(t) ? Date.now() : t });
  }
  return items.sort((a, b) => b.time - a.time).slice(0, 15);
}

const V_STATUS = ["verified", "partially_verified", "unverified", "false_misleading"];
const normStatus = (s) => (V_STATUS.includes(s) ? s : "unverified");
const strArr = (a) => (Array.isArray(a) ? a.map((x) => String(x)).filter(Boolean).slice(0, 8) : []);
const makeSlug = (s, id) =>
  (String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "news") + "-" + id.slice(-5);

// লেখার মতো যথেষ্ট প্রমাণ আছে কি না
const hasEnoughEvidence = (v) =>
  v.enough && (v.verdict === "verified" || v.verdict === "partially_verified") && (v.primarySource || v.independentSources >= 2);

const reviewReason = (v) =>
  v.verdict === "false_misleading"
    ? "সম্ভাব্য ভুল বা বিভ্রান্তিকর খবর — সাবধানে দেখুন"
    : v.conflicts.length
    ? "সূত্রগুলোর মধ্যে পরস্পরবিরোধী তথ্য আছে"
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
    `- primarySource সবসময় false। enough: true শুধু তখনই, যখন লেখার মতো যথেষ্ট প্রমাণ আছে।\n` +
    `- claims সর্বোচ্চ ৮টি। supportedBy ও contradictedBy-তে শুধু সূত্রের নম্বর দাও (যেমন [1,3]) — যে নম্বরগুলো উপরের [ ] ভেতরে আছে।\n` +
    `- report.summary ৩-৪ বাক্য; keyFindings ৩-৮টি যাচাই-করা পয়েন্ট; background সংক্ষিপ্ত প্রেক্ষাপট; unclear = যা এখনো স্পষ্ট নয়।\n` +
    `- titleOptions: ৩-৫টি পেশাদার শিরোনাম (প্রতিটি ১২০ অক্ষরের মধ্যে, তথ্যভিত্তিক, ক্লিকবেইট নয়); why-তে এক বাক্যে কেন ভালো। title হবে এদের মধ্যে সেরাটি।\n\n` +
    `সংবাদ লেখার নিয়ম (content — enough সত্য হলে; মিথ্যা হলে content "" রাখো):\n` +
    `- সাধারণ বাংলা অনুচ্ছেদ; মার্কডাউন, তারকাচিহ্ন বা বুলেট নয়; অনুচ্ছেদের মাঝে একটি ফাঁকা লাইন।\n` +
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
    `"claims":[{"claim":"","status":"verified|partially_verified|unverified|false_misleading","evidence":"","supportedBy":[1],"contradictedBy":[]}],` +
    `"conflicts":[""],"uncertainties":[""],"sharedOriginNote":"",` +
    `"report":{"summary":"","keyFindings":[""],"background":"","unclear":[""]},` +
    `"titleOptions":[{"title":"","why":""}],` +
    `"title":"","summary":"","content":"","category":"","seoTitle":"","metaDescription":"","keywords":[""],"slug":"","imagePrompt":"","socialPost":""}`;

  const readN = new Set(evd.pages.map((p) => p.n));
  const byN = {};
  for (const h of evd.headlines) byN[h.n] = h;
  const sources = evd.headlines
    .map((x) => ({ name: x.name || "", title: `${x.name || ""}: ${x.title}`, url: x.url, read: readN.has(x.n) }))
    .slice(0, 12);

  // সূত্র-নম্বর → নাম ও লিংক (যাচাইয়ের লিংক)
  const refNums = (a) =>
    [...new Set((Array.isArray(a) ? a : []).map((x) => parseInt(String(x).replace(/[^\d]/g, ""), 10)).filter((n) => byN[n]))];
  const refNames = (a) => refNums(a).map((n) => byN[n].name || byN[n].url);
  const refLinks = (a) => refNums(a).map((n) => ({ name: byN[n].name || "", title: byN[n].title, url: byN[n].url }));

  let r;
  try {
    r = await aiJSON(env, prompt, { temperature: 0.25, signal, prefer: aiOpts.prefer });
  } catch (e) {
    if (e && (e.quota || e.name === "TimeoutError" || e.name === "AbortError")) throw e;
    r = { uncertainties: ["AI-এর উত্তর পড়া যায়নি, আবার চেষ্টা করুন"] };
  }
  const rep = r.report || {};
  return {
    verdict: normStatus(r.verdict),
    enough: r.enough === true && (
      evd.pages.length >= 2 ||
      String(extraText || "").length >= 400 ||
      // নিউজরুমে trustedOne চালু থাকলে বড়/নির্ভরযোগ্য মাধ্যমের ১টি পুরো পেজই যথেষ্ট (outlet-নাম/লিংক দিয়ে মেলানো, শিরোনামের লেখা দিয়ে নয়)
      (aiOpts.trustedOne === true && evd.pages.some((pg) => nrIsTrusted(pg)))
    ),
    primarySource: false,
    independentSources: Math.min(evd.outlets || 0, Number(r.independentSources) || 0) || (String(extraText || "").length >= 400 ? 1 : 0),
    claims: (Array.isArray(r.claims) ? r.claims : []).slice(0, 8).map((c) => ({
      claim: String(c.claim || ""),
      status: normStatus(c.status),
      evidence: String(c.evidence || ""),
      supportedBy: refNames(c.supportedBy),
      contradictedBy: refNames(c.contradictedBy),
      links: refLinks(c.supportedBy).slice(0, 4),
    })),
    conflicts: strArr(r.conflicts),
    uncertainties: strArr(r.uncertainties),
    sharedOriginNote: String(r.sharedOriginNote || ""),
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
      out.push({ name, title: it.title, url });
    }
    if (out.length >= 8) break;
  }
  return out;
}

async function createReport(env, topic, input) {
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

  // ২) দৈনিক সীমা
  const today = dhakaDate();
  const rs = (await fb(env, "GET", "reportState")) || {};
  const used = rs.date === today ? Number(rs.count || 0) : 0;
  const cap = Number(env.REPORT_LIMIT || 30);
  if (used >= cap) throw new Error(`আজকের রিপোর্টের সীমা (${cap}টি) শেষ — কাল আবার চেষ্টা করুন`);

  // ৩) একবারই Gemini, সর্বোচ্চ REPORT_TIMEOUT_MIN মিনিট
  const mins = Number(env.REPORT_TIMEOUT_MIN || 10);

  // সূত্র: গুগল-নিউজে বিষয়টি খুঁজে পাওয়া সংবাদ + অ্যাডমিনের পেস্ট করা লেখা/লিংক
  let extraText = String(input.text || "").trim().slice(0, 9000);
  if (input.url) {
    try { extraText += "\n" + (await textFromUrl(String(input.url).trim())); } catch (e) { /* লিংক না খুললে বাদ */ }
  }
  extraText = extraText.trim().slice(0, 12000);
  const found = await findNews(topic);
  const evd = await gatherEvidence(found, 4);
  if (evd.headlines.length < 2 && extraText.length < 200) {
    throw new Error(`এই বিষয়ে যথেষ্ট সূত্র পাওয়া যায়নি (খুঁজে পাওয়া: ${evd.headlines.length}টি) — নিউজের লিংক বা তথ্য সাথে দিন`);
  }

  let v;
  try {
    v = await researchReport(env, topic, categories, preferred, AbortSignal.timeout(mins * 60000), evd, extraText);
  } catch (e) {
    if (e && (e.name === "TimeoutError" || e.name === "AbortError")) {
      throw new Error(`নির্ধারিত সময় (${mins} মিনিট) শেষ হয়ে গেছে — আবার চেষ্টা করুন`);
    }
    throw e;
  }

  // ৪) ড্রাফট সংরক্ষণ (অ্যাডমিন রিভিউয়ের জন্য)
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const enough = hasEnoughEvidence(v) && v.content;
  const base = {
    topic,
    sources: v.sources,
    needSources: 2,
    claims: v.claims,
    verificationStatus: v.verdict,
    independentSources: v.independentSources,
    primarySource: v.primarySource,
    uncertainties: v.uncertainties,
    warnings: [...v.conflicts, ...(v.sharedOriginNote ? [v.sharedOriginNote] : [])],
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
        title: topic,
        category: v.category,
        reviewStatus: "review_required",
        reviewNote: reviewReason(v),
      };
  await fb(env, "PUT", `drafts/${id}`, doc);
  await fb(env, "PUT", `reportCache/${key}`, { draftId: id, at: Date.now() });
  await fb(env, "PUT", "reportState", { date: today, count: used + 1 });
  return { draftId: id, cached: false, verdict: v.verdict, enough: !!enough, titleOptions: v.titleOptions.length };
}

// ---------- CORS: অ্যাডমিন প্যানেল আলাদা ঠিকানায় (GitHub Pages) থাকলে সেখান থেকে API ডাকার অনুমতি ----------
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

async function handleAI(request, env, url) {
  if (request.method !== "POST") return jsonRes({ error: "POST ব্যবহার করুন" }, 405);
  const admin = await requireAdmin(request, env);
  if (!admin) return jsonRes({ error: "অনুমতি নেই" }, 401);

  const input = await request.json().catch(() => ({}));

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
      if (input.url) source += "\n" + (await textFromUrl(String(input.url).trim()));
      source = source.trim().slice(0, 14000);
      if (source.length < 30) return jsonRes({ error: "তথ্য বা লিংক দিন (অন্তত কয়েক বাক্য)" }, 400);

      const categories =
        Array.isArray(input.categories) && input.categories.length
          ? input.categories.map(String).slice(0, 30)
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
        if (x.length > 280) x = x.slice(0, 279).replace(/\s+\S*$/, "") + "…";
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
    const em = String((e && e.message) || e);
    if (!url.pathname.endsWith("/status")) {
      await flushStatus(env, { kind: url.pathname.split("/").pop(), ok: false, msg: "ব্যর্থ", error: em.slice(0, 300) });
    }
    return jsonRes({ error: em }, 500);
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
    minSources: pick(c.minSources, [2, 3], Number(env.MIN_SOURCES || 3) === 2 ? 2 : 3),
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
const nrAiOpts = (cfg, env) => ({ prefer: cfg.writer === "workers" && env.AI && env.AI_MODEL ? "workers" : "gemini", social5: true, intl: true, trustedOne: cfg.trustedOne === true });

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

// ধাপ ৩: কোড-নির্ধারিত গেট — ফাঁকা তালিকা = সব পাস
function nrGate(env, cfg, v, evd, qa) {
  const fails = [];
  const minQa = Number(env.MIN_QA_SCORE || 85);
  if (!v.enough || !v.content) fails.push("প্রমাণ অপর্যাপ্ত বা লেখা তৈরি হয়নি");
  if (v.verdict !== "verified") fails.push(`যাচাই-স্ট্যাটাস: ${v.verdict}`);
  const indep = Math.min(Number(v.independentSources) || 0, evd.outlets || 0);
  // বড়/নির্ভরযোগ্য সংবাদমাধ্যম বা প্রাথমিক উৎসের পুরো লেখা পড়া গেলে একটি সূত্রই যথেষ্ট
  const needSrc = nrNeedSources(cfg, v);
  const trusted = needSrc === 1;
  if (indep < needSrc) fails.push(`স্বাধীন সূত্র ${indep}টি (দরকার ${needSrc})`);
  if (evd.pages.length < (trusted ? 1 : 2)) fails.push(`${trusted ? 1 : 2}টির কম সূত্রের পুরো লেখা পড়া গেছে`);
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
  const missing = nums.filter((n) => !evNums.has(numKey(n)));
  if (missing.length) fails.push("সূত্রে নেই এমন সংখ্যা: " + missing.slice(0, 5).join(", "));
  if (!qa) fails.push("সম্পাদক-QA হয়নি");
  else {
    if (!qa.approve) fails.push("সম্পাদক অনুমোদন দেয়নি");
    if (qa.unsupported.length) fails.push("সূত্রহীন বাক্য: " + qa.unsupported.slice(0, 2).join(" / "));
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
  if (evd.headlines.length < 3) return { ...rec, result: "skipped_few_sources", found: evd.headlines.length };

  const v = await researchReport(env, topic, categories, "", AbortSignal.timeout(8 * 60000), evd, "", nrAiOpts(cfg, env));
  if (v.content) v.content = nrCleanContent(v.content);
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
  const willPublish = pass && cfg.autoPublish === true;
  const now = Date.now();
  const id = now.toString(36) + Math.random().toString(36).slice(2, 6);
  const imageUrl = hasText ? await nrImage(env, v.imagePrompt) : "";

  const base = {
    topic, kind, auto: true, runId, theme: meta.theme || "", slot: meta.slot == null ? null : meta.slot, eventDate: v.eventDate || meta.eventDate || "", qa: qa || null, gateFailures: fails, needSources: nrNeedSources(cfg, v),
    sources: v.sources, claims: v.claims, verificationStatus: v.verdict, independentSources: v.independentSources,
    primarySource: false, uncertainties: v.uncertainties,
    warnings: [...v.conflicts, ...(v.sharedOriginNote ? [v.sharedOriginNote] : [])],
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
    const body = v.content +
      "\n\n(এই সংবাদ AI সহায়তায় তৈরি এবং একাধিক সূত্রের সাথে স্বয়ংক্রিয়ভাবে যাচাই করা হয়েছে।" + (imageUrl ? " ছবিটি AI-নির্মিত প্রতীকী চিত্র, ঘটনাস্থলের আসল ছবি নয়।" : "") + ")";
    const created = await fb(env, "POST", "posts", {
      title: draft.title, category: draft.category, description: body, imageUrl, status: "published",
      authorId: "ai-newsroom", authorName: "AR News ডেস্ক", createdAt: now, updatedAt: now,
      summary: draft.summary, seoTitle: draft.seoTitle, metaDescription: draft.metaDescription,
      keywords: draft.keywords, slug: draft.slug, aiGenerated: true, autoNews: true, eventDate: draft.eventDate || "", verificationStatus: "verified",
      sources: v.sources.filter((s) => /^https?:\/\//i.test(s.url)).slice(0, 10).map((s) => ({ title: s.title || "", url: s.url })),
    });
    postId = created && created.name;
    if (postId) { draft.postId = postId; draft.publishedAt = now; } else draft.reviewStatus = "pending_review";
  }
  await fb(env, "PATCH", "", { [`drafts/${id}`]: draft, [`newsroomState/seen/${seenKey}`]: now });
  return { ...rec, result: postId ? "published" : pass ? "draft_dry_run" : hasText ? "held_for_review" : "insufficient", draftId: id, postId, fails, image: !!imageUrl };
}

const NR_KEPT = ["published", "draft_dry_run", "held_for_review"];
const NR_ATTEMPT_COST = 30; // একটি প্রার্থী চেষ্টায় আনুমানিক সর্বোচ্চ অনুরোধ

async function nrFinish(env, cfg, job, today) {
  const results = job.results || [];
  const keptRes = results.find((r) => NR_KEPT.includes(r.result));
  const daily = (await fb(env, "GET", "newsroomState/daily").catch(() => null)) || {};
  const base = daily.date === today ? Number(daily.count || 0) : 0;
  await fb(env, "PUT", "newsroomState/daily", { date: today, count: base + job.kept }).catch(() => {});
  if (keptRes && keptRes.theme) await fb(env, "PUT", "newsroomState/rot", { last: keptRes.theme }).catch(() => {});
  const run = { at: Date.now(), date: today, manual: !!job.manual, slot: job.slot == null ? null : job.slot, dryRun: !cfg.autoPublish, cleaned: job.cleaned || 0, kept: job.kept, items: results.slice(0, 16) };
  await fb(env, "PUT", `newsroomRuns/${job.id}`, run).catch(() => {});
  await fb(env, "PUT", "newsroomState/job", null).catch(() => {});
  const pub = results.filter((r) => r.result === "published").length;
  const del = results.filter((r) => r.result === "discarded_weak_evidence").length;
  await flushStatus(env, { kind: "newsroom", ok: job.kept > 0, msg: `অটো নিউজ: ${job.kept}টি খবর পাওয়া গেছে (প্রকাশ ${pub}টি), ${del}টি যাচাইয়ে বাদ${job.kept ? "" : " — স্লট বাদ"}${run.dryRun ? ", অটো-প্রকাশ বন্ধ" : ""}` });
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
  let job = await fb(env, "GET", "newsroomState/job").catch(() => null);
  if (job && t0 - Number(job.startedAt || 0) > 3 * 3600000) job = null; // বাসি কাজ বাদ
  if (job && job.lockedAt && t0 - Number(job.lockedAt) < 240000) return { busy: true, pending: true, runId: job.id };

  const categories = env.CATEGORIES ? listFrom(env.CATEGORIES) : DEFAULT_CATEGORIES;
  if (!job) {
    let slotMin = null;
    if (!opts.manual) {
      if (!cfg.enabled) return { skipped: "অটোমেশন বন্ধ" };
      slotMin = nrDueSlot(cfg, nrDhakaMin(t0));
      if (slotMin == null) return { skipped: "এখন নির্ধারিত স্লট নয়" };
      const slotKey = `${today}-s${slotMin}`;
      if (await fb(env, "GET", `newsroomState/slots/${slotKey}`)) return { skipped: "এই স্লট আগেই হয়েছে" };
      await fb(env, "PUT", `newsroomState/slots/${slotKey}`, t0);
    }
    const daily = (await fb(env, "GET", "newsroomState/daily").catch(() => null)) || {};
    const base = daily.date === today ? Number(daily.count || 0) : 0;
    if (base >= cfg.dailyMax && !opts.manual) return { skipped: `আজকের সীমা (${cfg.dailyMax}টি) শেষ` };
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
    job = { id: t0.toString(36), startedAt: t0, manual: !!opts.manual, slot: slotMin, base, cleaned, pool, idx: 0, kept: 0, got: [], results, lockedAt: t0 };
    await fb(env, "PUT", "newsroomState/job", job);
  } else {
    await fb(env, "PATCH", "newsroomState/job", { lockedAt: t0 }).catch(() => {});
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
    let r;
    try { r = await nrRunOne(env, cfg, e.k, e.t, job.id, categories, { theme: e.theme || "", slot: job.slot, eventDate: e.ev || "" }); }
    catch (err) { r = { kind: e.k, topic: e.t, theme: e.theme || "", result: "error", error: String((err && err.message) || err).slice(0, 200) }; }
    job.results.push(r);
    job.idx += 1;
    if (NR_KEPT.includes(r.result)) { job.kept += 1; job.got.push(e.w); }
    await fb(env, "PUT", "newsroomState/job", { ...job, lockedAt: Date.now() }).catch(() => {});
  }
  if (pending) {
    await fb(env, "PUT", "newsroomState/job", { ...job, lockedAt: 0 }).catch(() => {});
    return { pending: true, runId: job.id, kept: job.kept, tried: job.results.length };
  }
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
    if ([2, 3].includes(Number(input.minSources))) patch.minSources = Number(input.minSources);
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
    slotsToday: slots.map((m) => ({ m, done: !!doneObj[`${today}-s${m}`] })),
    job: job ? { idx: Number(job.idx || 0), total: (job.pool || []).length, theme: ((job.pool || [])[Number(job.idx || 0)] || {}).theme || "", slot: job.slot == null ? null : job.slot } : null,
    lastPublished: lastPub ? { title: lastPub.title, at: lastPub.publishedAt, category: lastPub.category, theme: lastPub.theme || "" } : null,
  };
  return { config: cfg, runs, monitor, themeInfo: NR_THEMES.map((x) => ({ key: x.key, bn: x.bn, en: x.en })), caps: { workersAi: !!(env.AI && env.AI_MODEL), image: !!(env.AI && env.IMGBB_API_KEY) } };
}

export default {
  // cron: নিউজরুম (wrangler-এ triggers.crons যোগ করতে হবে)
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runNewsroom(env).catch((e) => flushStatus(env, { kind: "newsroom", ok: false, msg: "ব্যর্থ", error: String((e && e.message) || e).slice(0, 300) })));
  },

  async fetch(request, env) {
    const url = new URL(request.url);

    // AI অ্যাডমিন API (লগইন করা অ্যাডমিন ছাড়া কাজ করে না)
    if (url.pathname.startsWith("/api/ai/")) {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request) });
      return withCors(request, await handleAI(request, env, url));
    }

    // পুরোনো শেয়ার লিংক: /feed.html?post=ID → আসল নিউজ পেজে (301)
    const postId = url.pathname === "/feed.html" ? url.searchParams.get("post") : null;
    if (postId && /^[\w-]+$/.test(postId)) {
      return Response.redirect(`${SITE}/news/${postId}.html`, 301);
    }

    // /news/ID  বা  /news/ID.html — সবার জন্য একই
    const m = url.pathname.match(/^\/news\/([\w-]+?)(?:\.html)?\/?$/);
    if (m) {
      const res = await env.ASSETS.fetch(request);
      if (res.status !== 404) return res;
      try {
        const post = await getPost(m[1]);
        if (post) return htmlResponse(pageHTML(m[1], post));
      } catch (e) {
        // Firebase সমস্যা হলে আসল ৪০৪ই যাবে
      }
      return res;
    }

    return env.ASSETS.fetch(request);
  },
};
