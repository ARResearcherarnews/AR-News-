// AR News — Firebase থেকে প্রকাশিত পোস্টের স্ট্যাটিক HTML (/news/ID.html) তৈরি করে।
// চালানো: node build-news.mjs   (Node 18+; কোনো dependency নেই)
//
// দায়িত্ব-ভাগ (Phase 8):
//   • GitHub Actions + এই স্ক্রিপ্ট = শুধু স্ট্যাটিক /news/*.html স্ন্যাপশট (এবং ফলব্যাক sitemap.fallback.xml)।
//   • Cloudflare Worker = লাইভ sitemap.xml / news-sitemap.xml / rss.xml / robots.txt এবং নতুন পোস্টের ডাইনামিক পেজ।
//   • পেজের HTML একই news-template.mjs থেকে আসে — Worker ও এই স্ক্রিপ্টে কোনো পার্থক্য নেই।
//
// নিরাপত্তা (আগের সংস্করণ প্রথমে `rm -rf news` করত; Firebase ফাঁকা/ব্যর্থ হলে সব পেজ হারাতে পারত):
//   • আগে সব পেজ অস্থায়ী ফোল্ডারে বানিয়ে যাচাই করি; তারপরই news/-এ বসাই। কোনো ধাপ ব্যর্থ হলে news/ অক্ষত থাকে।
//   • শূন্য প্রকাশিত পোস্ট, বা আগের পেজের চেয়ে অনেক কম এলে (ডিফল্ট: >২০% মুছতে হলে) থামি — FORCE_PRUNE=1 দিলে তবেই চলে।
//   • মোছা হয় শুধু সেই পেজ, যার পোস্ট Firebase-এ এখন আর প্রকাশিত নয় (আনপাবলিশ/মুছে ফেলা)। অন্য কিছু কখনো নয়।

import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { pageHTML, relatedHTML } from "./news-template.mjs";
import { sitemapXml, newsSitemapXml, rssXml } from "./seo-xml.mjs";

const DB = "https://ar-news-ai-default-rtdb.firebaseio.com";
const NEWS_DIR = "news";
const TMP_DIR = ".news-build";

export const isPublished = (p) => p && (p.status === "published" || p.published === true);

export function selectPublished(data) {
  return Object.entries(data || {})
    .filter(([id, p]) => /^[\w-]+$/.test(id) && isPublished(p))
    .sort((a, b) => (Number(b[1].publishedAt || b[1].createdAt) || 0) - (Number(a[1].publishedAt || a[1].createdAt) || 0));
}

async function fetchPosts(tries = 4) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(`${DB}/posts.json`, { signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw new Error(`Firebase read failed: ${res.status}`);
      const data = await res.json();
      if (data !== null && typeof data !== "object") throw new Error("Firebase থেকে অপ্রত্যাশিত উত্তর");
      return data || {};
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
    }
  }
  throw lastErr;
}

// নতুন পেজ তৈরি করে (লেখা ছাড়া) — পরীক্ষা ও আসল বিল্ড দুটোতেই ব্যবহৃত
export function renderAll(posts) {
  return posts.map(([id, p]) => [id, pageHTML(id, p, relatedHTML(id, p, posts))]);
}

export function checkSafety({ publishedCount, existingIds, publishedIds, force = false, maxPruneRatio = 0.2 }) {
  const stale = existingIds.filter((id) => !publishedIds.has(id));
  if (publishedCount === 0 && existingIds.length > 0 && !force) {
    return { ok: false, stale, reason: `Firebase-এ ০টি প্রকাশিত পোস্ট, অথচ ${existingIds.length}টি পেজ আছে — সম্ভবত Rules/নেটওয়ার্ক সমস্যা; কিছু মোছা হয়নি` };
  }
  if (existingIds.length > 0 && stale.length / existingIds.length > maxPruneRatio && !force) {
    return { ok: false, stale, reason: `${stale.length}/${existingIds.length}টি পেজ মুছতে হতো (সীমা ${Math.round(maxPruneRatio * 100)}%) — সম্ভবত ডেটা-সমস্যা; কিছু মোছা হয়নি। সত্যিই দরকার হলে FORCE_PRUNE=1` };
  }
  return { ok: true, stale };
}

async function main() {
  const force = process.env.FORCE_PRUNE === "1";
  const data = await fetchPosts();
  const posts = selectPublished(data);
  const publishedIds = new Set(posts.map(([id]) => id));

  const existingIds = existsSync(NEWS_DIR)
    ? (await readdir(NEWS_DIR)).filter((f) => f.endsWith(".html")).map((f) => f.slice(0, -5))
    : [];

  const safety = checkSafety({ publishedCount: posts.length, existingIds, publishedIds, force });
  if (!safety.ok) {
    console.error("থামানো হয়েছে:", safety.reason);
    process.exit(1);
  }

  // ১) অস্থায়ী ফোল্ডারে বানাই ও যাচাই করি
  await rm(TMP_DIR, { recursive: true, force: true });
  await mkdir(TMP_DIR, { recursive: true });
  const rendered = renderAll(posts);
  for (const [id, html] of rendered) {
    if (!html.includes("</html>") || !html.includes(`/news/${id}.html`)) throw new Error(`অসম্পূর্ণ পেজ: ${id}`);
    await writeFile(`${TMP_DIR}/${id}.html`, html);
  }

  // ২) যাচাই পাস — এবার news/-এ বসাই (শুধু বদলানো/নতুন ফাইল লিখি)
  await mkdir(NEWS_DIR, { recursive: true });
  let written = 0;
  for (const [id, html] of rendered) {
    const target = `${NEWS_DIR}/${id}.html`;
    let same = false;
    try { same = (await readFile(target, "utf8")) === html; } catch (e) { /* নতুন ফাইল */ }
    if (!same) { await rename(`${TMP_DIR}/${id}.html`, target); written++; }
  }
  await rm(TMP_DIR, { recursive: true, force: true });

  // ৩) শুধু অপ্রকাশিত/মুছে-ফেলা পোস্টের পেজ সরাই
  for (const id of safety.stale) {
    await rm(`${NEWS_DIR}/${id}.html`, { force: true });
    console.log("সরানো হলো (আর প্রকাশিত নয়):", id);
  }

  // ৪) ফলব্যাক সাইটম্যাপ (লাইভ সাইটম্যাপ Worker বানায়; Worker ব্যর্থ হলে এটি দেওয়া হয়)
  const items = posts.map(([id, p]) => ({ id, p }));
  await writeFile("sitemap.fallback.xml", sitemapXml(items));
  // সাইট GitHub Pages থেকে চললে Worker নেই — তাই স্ট্যাটিক ফাইলও লিখি। Worker সামনে থাকলে সে-ই লাইভ ভার্সন দেয় (run_worker_first)।
  await writeFile("sitemap.xml", sitemapXml(items));
  await writeFile("news-sitemap.xml", newsSitemapXml(items, Date.now()));
  await writeFile("rss.xml", rssXml(items));

  console.log(`Done: ${posts.length} posts, ${written} pages written, ${safety.stale.length} removed`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
