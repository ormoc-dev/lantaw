/**
 * Thailand player shell.
 * The upstream embed page injects its own ad, push, and tracker scripts.
 * This serves that player from our origin with those scripts removed,
 * ?ads=0 (their own preroll switch), and a script policy that only allows
 * the player and JW Player.
 */

const UPSTREAM = "https://braflix.dev";
const PLAYER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const QUERY_KEYS = new Set([
  "primaryColor",
  "color",
  "secondaryColor",
  "iconColor",
  "autoplay",
  "startAt",
  "title",
  "poster",
  "nextbutton",
  "autonext",
  "resume",
  "sub",
  "sub_file",
  "sub_label",
  "audio",
  "debug",
  "ads",
]);

function textResult(status, body, contentType, extraHeaders = {}) {
  return {
    status,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Access-Control-Allow-Origin": "*",
      "Cross-Origin-Resource-Policy": "cross-origin",
      ...extraHeaders,
    },
    body,
  };
}

function unavailable(status = 502) {
  return textResult(status, "Player unavailable", "text/plain; charset=utf-8");
}

function isTitleId(value) {
  return /^(\d+|tt\d+)$/i.test(String(value || ""));
}

function isAssetName(value) {
  return /^[A-Za-z0-9._-]+\.js$/.test(String(value || "")) && !String(value).includes("..");
}

function filteredQuery(query = {}) {
  const params = new URLSearchParams();
  for (const [key, raw] of Object.entries(query)) {
    if (!QUERY_KEYS.has(key)) continue;
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (value == null || value === "") continue;
    params.set(key, String(value).slice(0, 200));
  }
  params.set("ads", "0");
  return params;
}

async function upstream(pathAndQuery, accept) {
  const response = await fetch(`${UPSTREAM}${pathAndQuery}`, {
    redirect: "follow",
    headers: {
      Accept: accept,
      "User-Agent": PLAYER_UA,
      Referer: `${UPSTREAM}/`,
    },
  });
  if (!response.ok) return null;
  return response.text();
}

function escapeAttr(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
}

function guardScript({ route, playerPrefix }) {
  const routeJson = JSON.stringify(route);
  const prefixJson = JSON.stringify(playerPrefix);
  return `(function(){
window.__LANTAW_ROUTE=${routeJson};
window.__LANTAW_PLAYER_PREFIX=${prefixJson};
var UP=${JSON.stringify(UPSTREAM)};
function rewrite(url){
  try{
    var u=new URL(url,location.href);
    if(u.pathname==="/dash-proxy"||u.pathname.indexOf("/api/")===0||u.pathname.indexOf("/v/")===0||u.pathname.indexOf("/p/")===0){
      return UP+u.pathname+u.search+u.hash;
    }
  }catch(e){}
  return url;
}
var nativeFetch=window.fetch.bind(window);
window.fetch=function(input,init){
  if(typeof input==="string") input=rewrite(input);
  return nativeFetch(input,init);
};
var nativeOpen=XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open=function(method,url){
  var rest=Array.prototype.slice.call(arguments,2);
  return nativeOpen.apply(this,[method,rewrite(url)].concat(rest));
};
window.open=function(){return null;};
})();`;
}

function cleanHtml(html, { route, playerPrefix, assetSrc, pageOrigin }) {
  let out = String(html)
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  out = out.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (full, attrs, body) => {
    if (body.includes("__JW_KEY") && !/\bfunction\b/.test(body)) return full;
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs);
    if (src && src[1].includes("jwpcdn.com/player")) return full;
    if (src && /\/assets\/embed\.js/i.test(src[1])) {
      return `<script type="module" src="${escapeAttr(assetSrc)}"></script>`;
    }
    return "";
  });

  const boot = `<script>${guardScript({ route, playerPrefix })}</script>`;
  if (out.includes("<script type=\"module\"")) {
    out = out.replace("<script type=\"module\"", `${boot}\n<script type="module"`);
  } else {
    out = out.replace("</body>", `${boot}</body>`);
  }

  // JW loads extra components with protocol-relative URLs. On http://localhost
  // those become http://ssl.p.jwpcdn.com, so both schemes have to be allowed.
  const jw = "https://ssl.p.jwpcdn.com http://ssl.p.jwpcdn.com";
  const csp = [
    `script-src 'unsafe-inline' ${pageOrigin} ${jw}`,
    `script-src-elem 'unsafe-inline' ${pageOrigin} ${jw}`,
    "style-src 'unsafe-inline' https: http:",
    "img-src * data: blob:",
    "media-src * blob: data:",
    "connect-src https: http: wss:",
    "font-src data: https: http:",
    `worker-src blob: ${jw}`,
    `frame-src ${jw}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");

  return { html: out, csp };
}

export function patchPlayerScript(source, assetBase) {
  const base = assetBase.endsWith("/") ? assetBase : `${assetBase}/`;
  let js = String(source).replaceAll("from './", `from '${base}`);
  js = js.replace(
    "const parts = location.pathname.split('/').filter(Boolean).map(decodeURIComponent);\nif (parts[0] === 'embed') parts.shift();",
    "const parts = String(window.__LANTAW_ROUTE || location.pathname).split('/').filter(Boolean).map(decodeURIComponent);\nconst embedAt = parts.lastIndexOf('embed');\nif (embedAt >= 0) parts.splice(0, embedAt + 1);"
  );
  js = js.replace(
    "location.pathname.startsWith('/embed/') ? '/embed' : ''",
    "window.__LANTAW_PLAYER_PREFIX || (location.pathname.lastIndexOf('/embed/') >= 0 ? location.pathname.slice(0, location.pathname.lastIndexOf('/embed/')) + '/embed' : '')"
  );
  js = js.replace(
    `function withToken(url) {
  if (!token) return url;
  const u = new URL(url, location.origin);
  u.searchParams.set('token', token);
  return u.origin === location.origin ? u.pathname + u.search : u.href;
}`,
    `function withToken(url) {
  const absolute = new URL(url, 'https://braflix.dev');
  if (token) absolute.searchParams.set('token', token);
  if (/^https?:\\/\\//i.test(String(url || '')) && absolute.origin !== 'https://braflix.dev') return url;
  return absolute.href;
}`
  );
  return js;
}

function pageOriginFromBase(publicBase) {
  try {
    return new URL(publicBase).origin;
  } catch {
    return "null";
  }
}

export async function handleThPlayer(input = {}) {
  const kind = input.kind === "asset" ? "asset" : "page";
  const publicBase = String(input.publicBase || "").replace(/\/$/, "");
  if (!/^https?:\/\//i.test(publicBase)) return unavailable(400);

  if (kind === "asset") {
    const file = String(input.file || "");
    if (!isAssetName(file)) return unavailable(404);
    const rawVersion = Array.isArray(input.query?.v) ? input.query.v[0] : input.query?.v;
    const version = String(rawVersion || "").replace(/[^A-Za-z0-9._-]/g, "").slice(0, 40);
    const qs = version ? `?v=${encodeURIComponent(version)}` : "";
    let source;
    try {
      source = await upstream(`/assets/${file}${qs}`, "text/javascript,*/*");
    } catch {
      return unavailable();
    }
    if (!source) return unavailable();
    const assetBase = `${publicBase}/assets/`;
    const body = file === "embed.js" ? patchPlayerScript(source, assetBase) : source.replaceAll("from './", `from '${assetBase}`);
    return textResult(200, body, "text/javascript; charset=utf-8");
  }

  const type = String(input.type || "");
  const id = String(input.id || "");
  const season = String(input.season || "");
  const episode = String(input.episode || "");
  if (type !== "movie" && type !== "tv") return unavailable(404);
  if (!isTitleId(id)) return unavailable(404);
  if (type === "tv" && (!/^\d+$/.test(season) || !/^\d+$/.test(episode))) return unavailable(404);

  const params = filteredQuery(input.query);
  const upstreamPath =
    type === "tv"
      ? `/embed/tv/${encodeURIComponent(id)}/${encodeURIComponent(season)}/${encodeURIComponent(episode)}?${params}`
      : `/embed/movie/${encodeURIComponent(id)}?${params}`;

  let html;
  try {
    html = await upstream(upstreamPath, "text/html");
  } catch {
    return unavailable();
  }
  if (!html || !html.includes("embed.js")) return unavailable();

  const version = /\/assets\/embed\.js\?([^"']+)/i.exec(html)?.[1] || "dash-4";
  const assetSrc = `${publicBase}/assets/embed.js?${version}`;
  const route =
    type === "tv" ? `/embed/tv/${id}/${season}/${episode}` : `/embed/movie/${id}`;
  const playerPrefix = `${new URL(publicBase).pathname.replace(/\/$/, "")}/embed`;
  const cleaned = cleanHtml(html, {
    route,
    playerPrefix,
    assetSrc,
    pageOrigin: pageOriginFromBase(publicBase),
  });

  return textResult(200, cleaned.html, "text/html; charset=utf-8", {
    "Content-Security-Policy": cleaned.csp,
    "Referrer-Policy": "strict-origin-when-cross-origin",
  });
}
