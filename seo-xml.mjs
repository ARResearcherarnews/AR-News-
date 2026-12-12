// AR News — sitemap.xml, news-sitemap.xml, rss.xml ও robots.txt তৈরির একমাত্র জায়গা।
// worker.js (লাইভ, সবসময় সতেজ) এবং build-news.mjs (ফলব্যাক-কপি sitemap.fallback.xml) — দুটোই এখান থেকে নেয়।
// ইনপুট: items = [{ id, p }] (শুধু প্রকাশিত পোস্ট; ড্রাফট/মুছে-ফেলা আগেই বাদ)। কোনো Node/Worker-নির্ভর API নেই।
import core from "./article-core.js";

export const SITE = core.SITE;
export const NEWS_WINDOW_MS = 48 * 3600 * 1000; // Google News: শুধু শেষ ৪৮ ঘণ্টা
export const NEWS_MAX_URLS = 1000; // Google News সাইটম্যাপের সীমা
export const SITEMAP_MAX_URLS = 50000; // সাইটম্যাপ প্রোটোকলের সীমা
export const RSS_ITEMS = 40;

// XML 1.0-এ অবৈধ কন্ট্রোল ক্যারেক্টার বাদ দিয়ে escape
export const xmlEsc = (s) =>
  String(s ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

export const XML_HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';

// ক্যানোনিকাল রুট: "/" পেজের canonical = /feed.html, তাই সাইটম্যাপে শুধু /feed.html (ডুপ্লিকেট ক্যানোনিকাল এড়াতে)
export const STATIC_PAGES = [
  { path: "feed.html", freq: "hourly", prio: "1.0", dynamicLastmod: true },
  { path: "about.html", freq: "monthly", prio: "0.5" },
  { path: "editorial-policy.html", freq: "monthly", prio: "0.5" },
  { path: "fact-checking-policy.html", freq: "monthly", prio: "0.5" },
  { path: "corrections-policy.html", freq: "monthly", prio: "0.5" },
  { path: "sources-policy.html", freq: "monthly", prio: "0.5" },
  { path: "editorial-team.html", freq: "monthly", prio: "0.5" },
  { path: "contact.html", freq: "monthly", prio: "0.4" },
  { path: "advertise.html", freq: "monthly", prio: "0.4" },
  { path: "privacy.html", freq: "monthly", prio: "0.3" },
];

const isoOrEmpty = (ms) => (Number(ms) > 0 ? new Date(Number(ms)).toISOString() : "");

// প্রকাশিত পোস্টকে ডুপ্লিকেট-মুক্ত, নতুন→পুরোনো ক্রমে সাজায়
export function normalize(items) {
  const seen = new Set();
  const out = [];
  for (const it of items || []) {
    if (!it || !it.p || !/^[\w-]+$/.test(String(it.id)) || seen.has(it.id)) continue;
    seen.add(it.id);
    out.push({ id: it.id, p: it.p, pub: core.publishedMs(it.p), mod: core.modifiedMs(it.p) });
  }
  return out.sort((a, b) => b.pub - a.pub);
}

export function sitemapXml(items) {
  const list = normalize(items).slice(0, SITEMAP_MAX_URLS - STATIC_PAGES.length);
  const newest = list.reduce((m, r) => Math.max(m, r.mod || 0), 0);
  const seen = new Set();
  let x = XML_HEAD + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
  const add = (loc, lastmod, freq, prio) => {
    if (seen.has(loc)) return;
    seen.add(loc);
    x += `  <url>\n    <loc>${xmlEsc(loc)}</loc>\n${lastmod ? `    <lastmod>${lastmod}</lastmod>\n` : ""}${freq ? `    <changefreq>${freq}</changefreq>\n` : ""}${prio ? `    <priority>${prio}</priority>\n` : ""}  </url>\n`;
  };
  for (const s of STATIC_PAGES) add(`${SITE}/${s.path}`, s.dynamicLastmod ? isoOrEmpty(newest) : "", s.freq, s.prio);
  for (const r of list) add(core.articleUrl(r.id), isoOrEmpty(r.mod || r.pub), "weekly", "0.7");
  return x + "</urlset>\n";
}

export function newsSitemapXml(items, now = Date.now()) {
  const cutoff = now - NEWS_WINDOW_MS;
  const list = normalize(items).filter((r) => r.pub >= cutoff && r.pub <= now + 5 * 60000).slice(0, NEWS_MAX_URLS);
  let x =
    XML_HEAD +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">\n';
  for (const r of list) {
    x +=
      `  <url>\n    <loc>${xmlEsc(core.articleUrl(r.id))}</loc>\n    <news:news>\n      <news:publication>\n        <news:name>AR News</news:name>\n        <news:language>bn</news:language>\n      </news:publication>\n` +
      `      <news:publication_date>${isoOrEmpty(r.pub)}</news:publication_date>\n      <news:title>${xmlEsc(r.p.title || "AR News")}</news:title>\n    </news:news>\n  </url>\n`;
  }
  return x + "</urlset>\n";
}

export function rssXml(items, limit = RSS_ITEMS) {
  const list = normalize(items).slice(0, limit);
  const built = list.reduce((m, r) => Math.max(m, r.mod || r.pub || 0), 0);
  let x =
    XML_HEAD +
    `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>\n` +
    `<title>AR News</title>\n<link>${SITE}/feed.html</link>\n<description>AR News — যাচাইভিত্তিক বাংলা সংবাদ</description>\n<language>bn</language>\n` +
    (built ? `<lastBuildDate>${new Date(built).toUTCString()}</lastBuildDate>\n` : "") +
    `<atom:link href="${SITE}/rss.xml" rel="self" type="application/rss+xml"/>\n`;
  for (const r of list) {
    const url = core.articleUrl(r.id);
    const a = core.authorInfo(r.p);
    x +=
      `<item>\n<title>${xmlEsc(r.p.title || "AR News")}</title>\n<link>${xmlEsc(url)}</link>\n<guid isPermaLink="true">${xmlEsc(url)}</guid>\n` +
      (r.pub ? `<pubDate>${new Date(r.pub).toUTCString()}</pubDate>\n` : "") +
      `<dc:creator>${xmlEsc(a.name)}</dc:creator>\n` +
      (r.p.category ? `<category>${xmlEsc(r.p.category)}</category>\n` : "") +
      `<description>${xmlEsc(core.describe(r.p))}</description>\n</item>\n`;
  }
  return x + "</channel></rss>\n";
}

export function robotsTxt() {
  return (
    "User-agent: *\n" +
    "Allow: /\n" +
    "Disallow: /api/\n" +
    "Disallow: /admin.html\n" +
    "Disallow: /login.html\n" +
    "Disallow: /profile.html\n" +
    "Disallow: /settings.html\n" +
    "Disallow: /notifications.html\n\n" +
    `Sitemap: ${SITE}/sitemap.xml\n` +
    `Sitemap: ${SITE}/news-sitemap.xml\n`
  );
}
