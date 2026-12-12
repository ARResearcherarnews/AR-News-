/* AR News — সংবাদ-পেজের শেয়ার্ড কোর (একটাই উৎস)।
   ব্যবহার করে: ১) news-template.mjs (Worker-এর pageHTML ও build-news.mjs), ২) feed.html (ব্রাউজারের "Full Story")।
   তাই স্ট্যাটিক, ডাইনামিক ও ফিড — তিন জায়গায় শিরোনাম/লেখার কাঠামো/তথ্যসূত্র/লেখক/Schema একই নিয়মে তৈরি হয়।
   নিয়ম: সংবাদের কোনো শব্দ, সংখ্যা, উদ্ধৃতি বা সূত্র বদলানো বা বাদ দেওয়া হয় না — শুধু HTML-কাঠামো (h2/h3/p) বসে।
   ফাইলটি UMD: Node/Wrangler-এ `import core from "./article-core.js"`, ব্রাউজারে window.ARArticle। */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ARArticle = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var SITE = "https://arnews.info";

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // ---------- তারিখ ----------
  // প্রকাশের সময়: publishedAt (নতুন, আলাদা ক্ষেত্র) → না থাকলে createdAt (পুরোনো পোস্ট)। ড্রাফট তৈরির সময় কখনোই নয়,
  // কারণ ড্রাফট আলাদা `drafts/` নোডে থাকে; `posts/`-এ লেখা হয় প্রকাশের মুহূর্তে।
  function publishedMs(p) {
    var v = Number(p && (p.publishedAt || p.createdAt));
    return v > 0 ? v : 0;
  }
  // সংশোধনের সময়: updatedAt; প্রকাশের ৫ মিনিটের মধ্যের সম্পাদনাকে "আপডেট" ধরা হয় না (দৃশ্যমান তারিখ ও Schema সামঞ্জস্য রাখতে)
  var UPDATE_GAP = 5 * 60 * 1000;
  function modifiedMs(p) {
    var pub = publishedMs(p);
    var u = Number(p && p.updatedAt);
    return u > 0 && u - pub >= UPDATE_GAP ? u : pub;
  }
  function fmtDate(ms) {
    var n = Number(ms);
    if (!(n > 0)) return "";
    try {
      return new Intl.DateTimeFormat("bn-BD", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Dhaka" }).format(new Date(n));
    } catch (e) { return ""; }
  }
  function iso(ms) {
    return Number(ms) > 0 ? new Date(Number(ms)).toISOString() : undefined;
  }

  // ---------- লেখক ----------
  // সংবাদ প্রতিষ্ঠান/ডেস্ক = Organization; প্রকৃত ব্যক্তির নাম = Person
  var ORG_RE = /(^|[\s_-])(desk|ডেস্ক|admin|এডমিন|অ্যাডমিন|newsroom|নিউজরুম|staff|ai)([\s_-]|$)|^ar\s*news$|^এআর\s*নিউজ$/i;
  function authorName(p) {
    var n = String((p && p.authorName) || "").replace(/\s+/g, " ").trim();
    return n || "AR News";
  }
  function authorSlug(name) {
    var latin = String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    if (latin && latin.length >= 3) return latin;
    var h = 5381;
    for (var i = 0; i < name.length; i++) h = ((h * 33) ^ name.charCodeAt(i)) >>> 0;
    return "a-" + h.toString(36);
  }
  function authorInfo(p) {
    var name = authorName(p);
    var isOrg = ORG_RE.test(name) || (p && (p.aiGenerated === true || p.autoNews === true) && !p.authorName);
    if (isOrg) return { type: "Organization", name: name, url: SITE + "/editorial-team.html", slug: "", person: false };
    var slug = authorSlug(name);
    return { type: "Person", name: name, url: SITE + "/editorial-team.html#author-" + slug, slug: slug, person: true };
  }

  // ---------- বিবরণ (description) ----------
  function oneLine(s) { return String(s || "").replace(/\s+/g, " ").trim(); }
  function clip(s, max) {
    s = oneLine(s);
    if (s.length <= max) return s;
    var cut = s.slice(0, max);
    var sp = cut.lastIndexOf(" ");
    return (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:—–-]+$/, "") + "…";
  }

  // ---------- লেখার কাঠামো ----------
  function splitBlocks(text) {
    return String(text == null ? "" : text)
      .replace(/\r\n?/g, "\n")
      .split(/\n[ \t\n]*/)
      .map(function (b) { return b.replace(/^\s+|\s+$/g, ""); })
      .filter(Boolean);
  }
  var NUM_HEAD = /^[(]?[০-৯0-9]+[.)।:]\s*\S/;
  function wordCount(s) { return oneLine(s).split(" ").filter(Boolean).length; }
  // উপশিরোনাম: একলাইনের ছোট ব্লক, বাক্য-শেষের চিহ্ন (। . ! ” ) ছাড়া (? বা : চলবে), এবং এর পরে লেখা আছে
  function isHeading(block, nextExists) {
    if (!nextExists) return false;
    if (/\n/.test(block)) return false;
    var t = block.trim();
    if (!t || t.length > 90 || wordCount(t) > 16) return false;
    if (/^[-•*·(\[]/.test(t)) return false;
    if (/[।.!”"’')\]…;,—–-]$/.test(t)) return false;
    if (/:$/.test(t) && (/[,،]/.test(t) || wordCount(t) > 8)) return false; // "…রয়েছে:" জাতীয় ভূমিকা-বাক্য, উপশিরোনাম নয়
    if (/।/.test(t)) return false;
    if (/https?:\/\//i.test(t)) return false;
    if (/^(?:তথ্যসূত্র|সূত্র|উৎস|Sources?)\s*[:：]/i.test(t)) return false; // "সূত্র: …" লাইন উপশিরোনাম নয়
    return true;
  }
  // [{type:"h2"|"h3"|"p"|"note", text}]
  function structure(text) {
    var blocks = splitBlocks(text);
    var out = [];
    var sawH2 = false;
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      if (isHeading(b, i < blocks.length - 1)) {
        if (NUM_HEAD.test(b) && sawH2) out.push({ type: "h3", text: b });
        else { out.push({ type: "h2", text: b }); sawH2 = true; }
      } else if (/^\(.*\)$/s.test(b) && /এই সংবাদ AI|AI সহায়তায়|AI-নির্মিত|স্বয়ংক্রিয় যাচাই/.test(b)) {
        out.push({ type: "note", text: b });
      } else {
        out.push({ type: "p", text: b });
      }
    }
    return out;
  }
  function renderBody(text) {
    return structure(text).map(function (x) {
      var inner = esc(x.text).replace(/\n/g, "<br>");
      if (x.type === "h2") return "<h2>" + inner + "</h2>";
      if (x.type === "h3") return "<h3>" + inner + "</h3>";
      if (x.type === "note") return '<p class="article-note">' + inner + "</p>";
      return "<p>" + inner + "</p>";
    }).join("\n");
  }
  // মেটা-বিবরণ: পোস্টে summary/metaDescription থাকলে সেটি; নইলে প্রথম অনুচ্ছেদ (উপশিরোনাম বাদ)
  function describe(p) {
    var given = oneLine(p && (p.metaDescription || p.summary));
    if (given) return clip(given, 160);
    var body = (p && (p.description || p.body)) || "";
    var first = structure(body).filter(function (x) { return x.type === "p"; })[0];
    return clip(first ? first.text : body, 160);
  }
  function bodyOf(p) { return String((p && (p.description || p.body)) || ""); }
  function readingMinutes(p) { return Math.max(1, Math.round(wordCount(bodyOf(p)) / 160)); }

  // ---------- তথ্যসূত্র ----------
  function sourceList(p) {
    var raw = Array.isArray(p && p.sources) ? p.sources : Object.values((p && p.sources) || {});
    var seen = {};
    return raw
      .filter(function (x) { return x && /^https?:\/\//i.test(String(x.url || "")); })
      .filter(function (x) { var k = String(x.url); if (seen[k]) return false; seen[k] = 1; return true; })
      .slice(0, 10);
  }
  var STATUS_LABEL = {
    verified: "স্বয়ংক্রিয় যাচাইয়ে সূত্রের সঙ্গে মিলেছে",
    partially_verified: "আংশিক যাচাইকৃত — সব তথ্য এখনো নিশ্চিত নয়",
  };
  function renderSources(p) {
    var list = sourceList(p);
    if (!list.length) return "";
    var st = STATUS_LABEL[p && p.verificationStatus];
    return (
      '<section class="src-list" aria-labelledby="src-h"><h2 id="src-h">তথ্যসূত্র ও যাচাইয়ের লিংক</h2>' +
      (st ? '<p class="src-status">' + esc(st) + "</p>" : "") +
      "<ul>" +
      list.map(function (x) {
        return '<li><a href="' + esc(x.url) + '" target="_blank" rel="nofollow noopener noreferrer">' + esc(x.title || x.url) + "</a></li>";
      }).join("") +
      "</ul></section>"
    );
  }

  // ---------- Schema ----------
  function articleUrl(id) { return SITE + "/news/" + id + ".html"; }
  function buildArticleLd(id, p) {
    var url = articleUrl(id);
    var title = (p && p.title) || "AR News";
    var a = authorInfo(p);
    var img = (p && p.imageUrl) || SITE + "/logo.png";
    var pub = publishedMs(p);
    var src = sourceList(p);
    var kw = Array.isArray(p && p.keywords) ? p.keywords.map(String).filter(Boolean).join(", ") : String((p && p.keywords) || "") || undefined;
    var author = { "@type": a.type, name: a.name, url: a.url };
    return {
      "@context": "https://schema.org",
      "@type": "NewsArticle",
      mainEntityOfPage: { "@type": "WebPage", "@id": url },
      url: url,
      headline: String(title).slice(0, 110),
      description: describe(p),
      image: [img],
      datePublished: iso(pub),
      dateModified: iso(modifiedMs(p)),
      author: author,
      publisher: { "@type": "NewsMediaOrganization", name: "AR News", url: SITE + "/", logo: { "@type": "ImageObject", url: SITE + "/logo.png" } },
      articleSection: (p && p.category) || undefined,
      inLanguage: "bn",
      isAccessibleForFree: true,
      keywords: kw || undefined,
      wordCount: wordCount(bodyOf(p)) || undefined,
      citation: src.length ? src.map(function (x) { return { "@type": "CreativeWork", name: x.title || x.url, url: x.url }; }) : undefined,
    };
  }
  function buildBreadcrumbLd(id, p) {
    return {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "AR News", item: SITE + "/feed.html" },
        { "@type": "ListItem", position: 2, name: String((p && p.title) || "AR News").slice(0, 110), item: articleUrl(id) },
      ],
    };
  }
  function ldScript(obj) {
    return JSON.stringify(obj).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  }

  return {
    SITE: SITE, esc: esc, fmtDate: fmtDate, iso: iso,
    publishedMs: publishedMs, modifiedMs: modifiedMs,
    authorInfo: authorInfo, authorSlug: authorSlug,
    describe: describe, clip: clip, bodyOf: bodyOf, readingMinutes: readingMinutes, wordCount: wordCount,
    splitBlocks: splitBlocks, structure: structure, renderBody: renderBody,
    sourceList: sourceList, renderSources: renderSources,
    articleUrl: articleUrl, buildArticleLd: buildArticleLd, buildBreadcrumbLd: buildBreadcrumbLd, ldScript: ldScript,
  };
});
