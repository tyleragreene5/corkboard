// Corkboard link previews: fetch a page and pull out its title, description, site name, author and picture.
// parse() is pure (no network) so it can be tested on its own.

function decode(s) {
  return String(s || "")
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim();
}
function clip(s, n) { s = decode(s); return s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s; }

function absolute(src, base) {
  src = String(src || "").trim();
  if (!src) return "";
  if (/^https?:\/\//i.test(src)) return src;
  const m = /^(https?:)\/\/([^\/?#]+)/i.exec(base);
  if (!m) return "";
  if (src.indexOf("//") === 0) return m[1] + src;
  if (src.charAt(0) === "/") return m[1] + "//" + m[2] + src;
  return "";
}

function parse(html, url) {
  html = String(html || "").slice(0, 400000);
  const meta = {};
  const tags = html.match(/<meta\s[^>]*>/gi) || [];
  for (const t of tags) {
    let key = "", val = "";
    const re = /([a-zA-Z:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m;
    while ((m = re.exec(t))) {
      const k = m[1].toLowerCase(), v = m[2] !== undefined ? m[2] : m[3];
      if (k === "property" || k === "name" || k === "itemprop") { if (!key) key = v.toLowerCase(); }
      else if (k === "content") val = v;
    }
    if (key && val && meta[key] === undefined) meta[key] = val;
  }
  const tm = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  let host = "";
  const hm = /^https?:\/\/([^\/?#:]+)/i.exec(url || "");
  if (hm) host = hm[1].replace(/^www\./i, "");
  let author = meta["author"] || meta["article:author"] || meta["og:article:author"] || meta["twitter:creator"] || "";
  if (/^https?:\/\//i.test(author)) author = "";
  return {
    title: clip(meta["og:title"] || meta["twitter:title"] || meta["title"] || (tm ? tm[1] : ""), 200),
    desc: clip(meta["og:description"] || meta["twitter:description"] || meta["description"] || "", 280),
    site: clip(meta["og:site_name"] || meta["application-name"] || "", 60),
    author: clip(author, 80),
    image: absolute(meta["og:image"] || meta["og:image:url"] || meta["twitter:image"] || meta["twitter:image:src"] || "", url),
    host: host,
  };
}

// Keep this from being pointed at the home network.
function blocked(url) {
  const m = /^(https?):\/\/(?:[^@\/]*@)?(\[[^\]]+\]|[^\/?#:]+)(?::\d+)?(?:[\/?#]|$)/i.exec(url || "");
  if (!m) return true;
  const h = m[2].toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.indexOf(".") === -1 && h.indexOf(":") === -1) return true;
  if (/\.(local|lan|internal|home|localdomain|corp)$/.test(h)) return true;
  if (h.indexOf(":") !== -1) return /^(::1?$|fc|fd|fe[89ab]|::ffff:)/.test(h);
  const ip = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (ip) {
    const a = +ip[1], b = +ip[2];
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127);
  }
  return false;
}

const OEMBED = [
  [/^https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com|youtube-nocookie\.com|youtu\.be)\//i, (u) => "https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(u)],
  [/^https?:\/\/(?:www\.|player\.)?vimeo\.com\//i, (u) => "https://vimeo.com/api/oembed.json?url=" + encodeURIComponent(u)],
  [/^https?:\/\/(?:open\.)?spotify\.com\//i, (u) => "https://open.spotify.com/oembed?url=" + encodeURIComponent(u)],
  [/^https?:\/\/(?:www\.)?soundcloud\.com\//i, (u) => "https://soundcloud.com/oembed?format=json&url=" + encodeURIComponent(u)],
];

function get(url, accept) {
  const res = $http.send({
    url: url, method: "GET", timeout: 9,
    headers: { "User-Agent": "Mozilla/5.0 (compatible; Corkboard link preview)", "Accept": accept || "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.8" },
  });
  return res;
}

function lookup(url) {
  if (blocked(url)) throw new Error("That address can't be previewed.");
  const out = { title: "", desc: "", site: "", author: "", image: "", host: "" };
  const hm = /^https?:\/\/([^\/?#:]+)/i.exec(url);
  out.host = hm ? hm[1].replace(/^www\./i, "") : "";
  for (const o of OEMBED) {
    if (!o[0].test(url)) continue;
    try {
      const r = get(o[1](url), "application/json");
      if (r.statusCode === 200) {
        const j = JSON.parse(r.raw || "{}");
        out.title = clip(j.title, 200); out.author = clip(j.author_name, 80); out.site = clip(j.provider_name, 60); out.image = absolute(j.thumbnail_url, url) || "";
        if (j.description) out.desc = clip(j.description, 280);
        if (out.title) return out;
      }
    } catch (e) { /* fall through to reading the page itself */ }
  }
  const r = get(url);
  if (r.statusCode >= 400) throw new Error("The site answered " + r.statusCode + ".");
  const p = parse(r.raw, url);
  return { title: p.title, desc: p.desc, site: p.site, author: p.author, image: p.image, host: out.host };
}

module.exports = { parse, blocked, lookup };
