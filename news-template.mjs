// AR News — সংবাদ-পেজের একটিমাত্র HTML টেমপ্লেট।
// build-news.mjs (স্ট্যাটিক /news/*.html) এবং worker.js (নতুন পোস্টের ডাইনামিক পেজ) — দুটোই এই ফাইল থেকে পেজ বানায়,
// তাই শিরোনাম, বিবরণ, ছবি, লেখক, ক্যাটাগরি, প্রকাশ/আপডেটের তারিখ, NewsArticle Schema, তথ্যসূত্র, Related, বিজ্ঞাপন-স্লট ও শেয়ার — সব এক।
// এখানে কোনো Node/Worker-নির্ভর API নেই (শুধু Intl, JSON) — দুই জায়গাতেই চলে। কোনো নতুন dependency নেই।
import core from "./article-core.js";

export const SITE = core.SITE;
export const ASSET_V = "20261213"; // news-actions.css/js ক্যাশ-বাস্টার; ফাইল বদলালে এটা বাড়ান

const { esc } = core;

export function relatedHTML(id, p, all) {
  const others = (all || []).filter(([oid]) => oid !== id);
  if (!others.length) return "";
  const cat = p.category || "সাধারণ";
  const same = others.filter(([, o]) => (o.category || "সাধারণ") === cat);
  const rest = others.filter(([oid]) => !same.some(([sid]) => sid === oid));
  const picks = [...same, ...rest].slice(0, 3);
  const cards = picks
    .map(([oid, o]) => {
      const t = esc(o.title || "শিরোনামহীন");
      const im = o.imageUrl
        ? `<img src="${esc(o.imageUrl)}" alt="${t}" width="640" height="360" loading="lazy" decoding="async" onerror="this.remove()">`
        : "";
      return `<a class="related-card" href="/news/${encodeURIComponent(oid)}.html">${im}<div class="related-meta">${esc(o.category || "সাধারণ")}</div><h4>${t}</h4></a>`;
    })
    .join("\n      ");
  return `<div class="related-posts">
    <h2>Related Posts</h2>
    <div class="related-grid">
      ${cards}
    </div>
  </div>`;
}

export function pageHTML(id, p, related = "") {
  const url = core.articleUrl(id);
  const title = p.title || "AR News";
  const desc = core.describe(p);
  const img = p.imageUrl || `${SITE}/logo.png`;
  const pub = core.publishedMs(p);
  const mod = core.modifiedMs(p);
  const category = p.category || "সাধারণ";
  const author = core.authorInfo(p);
  const imgAlt = String(p.imageAlt || title);

  const ld = core.buildArticleLd(id, p);
  const crumbs = core.buildBreadcrumbLd(id, p);
  const updated = mod > pub ? mod : 0;

  const authorHtml = author.person
    ? `<a rel="author" href="/editorial-team.html#author-${esc(author.slug)}">${esc(author.name)}</a>`
    : esc(author.name);

  return `<!DOCTYPE html>
<html lang="bn">
<head>
<meta charset="UTF-8">
<script async src="/analytics.js?v=${ASSET_V}"></script>
<script>
(function(){try{var t=localStorage.getItem("ar-theme");if(t==="dark"||t==="light")document.documentElement.setAttribute("data-theme",t);var i=parseInt(localStorage.getItem("ar-fontsize-idx"),10),F=[14,15.5,17,18.5,20];if(i>=0&&i<F.length)document.documentElement.style.setProperty("--article-font-size",F[i]+"px");}catch(e){}})();
</script>
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>${esc(title)} | AR News</title>
<meta name="description" content="${esc(desc)}">
<meta name="robots" content="index, follow, max-image-preview:large">
<meta name="author" content="${esc(author.name)}">
<link rel="canonical" href="${esc(url)}">
<link rel="icon" href="/logo.png">
<link rel="alternate" type="application/rss+xml" title="AR News" href="/rss.xml">
<meta property="og:type" content="article">
<meta property="og:site_name" content="AR News">
<meta property="og:locale" content="bn_BD">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(img)}">
<meta property="og:image:alt" content="${esc(imgAlt)}">
${pub ? `<meta property="article:published_time" content="${esc(core.iso(pub))}">\n` : ""}${mod ? `<meta property="article:modified_time" content="${esc(core.iso(mod))}">\n` : ""}<meta property="article:section" content="${esc(category)}">
<meta property="article:author" content="${esc(author.url)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${esc(img)}">
<script type="application/ld+json">${core.ldScript(ld)}</script>
<script type="application/ld+json">${core.ldScript(crumbs)}</script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Tiro+Bangla&family=Hind+Siliguri:wght@400;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/news-actions.css?v=${ASSET_V}">
</head>
<body>
<div class="detail-top">
  <a class="detail-back" href="/feed.html" aria-label="ফিরে যান">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
  </a>
  <a class="detail-brand" href="/feed.html">
    <img src="/logo.png" alt="" width="38" height="38">
    <div><b>AR News</b><small>Research-backed news</small></div>
  </a>
  <div class="detail-actions">
    <button class="detail-icon" id="detail-top-save" type="button" aria-label="সেভ করুন"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4.8A1.8 1.8 0 0 1 7.8 3h8.4A1.8 1.8 0 0 1 18 4.8V21l-6-4-6 4z"/></svg></button>
    <button class="detail-icon" id="detail-top-share" type="button" aria-label="শেয়ার করুন"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="2.6"/><circle cx="6" cy="12" r="2.6"/><circle cx="18" cy="19" r="2.6"/><path d="m8.3 10.8 7.4-4.3M8.3 13.2l7.4 4.3"/></svg></button>
  </div>
</div>
<main class="detail-body">
  <nav class="breadcrumbs" aria-label="Breadcrumb"><a href="/feed.html">AR News</a><span aria-hidden="true">›</span><span aria-current="page">${esc(title)}</span></nav>
  <article>
    <span class="px-cat">${esc(category)}</span>
    <h1 id="detail-title">${esc(title)}</h1>
    <div class="px-by">
      <img class="px-av" src="/logo.png" alt="" width="38" height="38">
      <div class="px-who"><strong>${authorHtml}</strong><small>${pub ? `<time class="date" datetime="${esc(core.iso(pub))}">${esc(core.fmtDate(pub))}</time>` : ""}${updated ? ` · আপডেট: <time datetime="${esc(core.iso(updated))}">${esc(core.fmtDate(updated))}</time>` : ""}</small></div>
      <span class="px-read"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>${core.readingMinutes(p).toLocaleString("bn-BD")} মিনিট পড়ুন</span>
    </div>
    ${p.imageUrl ? `<img class="cover" src="${esc(p.imageUrl)}" alt="${esc(imgAlt)}" width="1280" height="720" fetchpriority="high" decoding="async" onerror="this.remove()">` : ""}
    <div id="post-actions-mount"></div>
    <div class="body-text article-body" id="detail-text">
${core.renderBody(core.bodyOf(p))}
    </div>
    ${core.renderSources(p)}
    <div class="ad-slot" data-slot="after_article" aria-label="বিজ্ঞাপন"></div>
    <div class="author">Posted by: <strong>${authorHtml}</strong></div>
  </article>
  ${related}
  <div class="ad-slot" data-slot="bottom" aria-label="বিজ্ঞাপন"></div>
</main>
<footer class="site-foot">
  <a href="/about.html">About Us</a>
  <a href="/editorial-policy.html">Editorial Policy</a>
  <a href="/fact-checking-policy.html">Fact-checking</a>
  <a href="/corrections-policy.html">Corrections</a>
  <a href="/editorial-team.html">Editorial Team</a>
  <a href="/contact.html">Contact Us</a>
  <a href="/privacy.html">Privacy Policy</a>
</footer>
<script src="/news-actions.js?v=${ASSET_V}" data-post-id="${esc(id)}" defer></script>
</body>
</html>
`;
}
