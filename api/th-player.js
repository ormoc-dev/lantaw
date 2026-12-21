import { handleThPlayer } from "./thPlayerClean.mjs";

export default async function handler(req, res) {
  const q = req.query || {};
  const proto = String(req.headers["x-forwarded-proto"] || "https")
    .split(",")[0]
    .trim();
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "")
    .split(",")[0]
    .trim();
  const query = { ...q };
  for (const key of ["kind", "file", "type", "id", "s", "e", "season", "episode"]) {
    delete query[key];
  }

  try {
    const result = await handleThPlayer({
      kind: q.kind === "asset" ? "asset" : "page",
      type: q.type,
      id: q.id,
      season: q.s || q.season || "",
      episode: q.e || q.episode || "",
      file: q.file || "",
      query,
      publicBase: `${proto}://${host}/th-player`,
    });
    res.statusCode = result.status;
    for (const [name, value] of Object.entries(result.headers || {})) {
      res.setHeader(name, value);
    }
    res.end(result.body);
  } catch {
    res.statusCode = 502;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end("Player unavailable");
  }
}
