// Loads supabase/seed/dlsu-sources.json into ArcherBot's research library.
//   node tools/dlsu-sources.mjs > dlsu-sources.sql
//   supabase db query --remote=<ref> --file dlsu-sources.sql --yes
// Each source: { url, title, asOf, content (markdown) }. Content is split into
// ~900-character chunks that keep their nearest heading, so search hits read
// on their own. Re-running replaces the chunks of every source in the file.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const file = process.argv[2] || fileURLToPath(new URL("../supabase/seed/dlsu-sources.json", import.meta.url));
const sources = JSON.parse(readFileSync(file, "utf8"));
const MAX = 900;

export function chunk(markdown) {
  const out = [];
  let heading = "";
  let buf = [];
  let tableHead = "";
  const flush = () => {
    const body = buf.join("\n").trim();
    if (body.replace(/[|\-\s]/g, "").length > 40) out.push({ heading, body });
    buf = [];
  };
  for (const line of markdown.split("\n")) {
    const h = line.match(/^#{1,6}\s+(.*)/);
    if (h) { flush(); heading = h[1].trim().slice(0, 140); tableHead = ""; continue; }
    if (/^\|.*\|$/.test(line.trim())) {
      if (!tableHead) tableHead = line.trim();
      else if (/^\|[\s\-|]+\|$/.test(line.trim())) continue;
    } else tableHead = "";
    const size = buf.reduce((n, l) => n + l.length + 1, 0);
    if (size + line.length > MAX && buf.length) {
      flush();
      if (tableHead && line.trim().startsWith("|")) buf.push(tableHead);
    }
    if (line.length > MAX) {
      for (const sentence of line.match(/[^.!?]+[.!?]+\s*|.+$/g) || [line]) {
        if (buf.reduce((n, l) => n + l.length + 1, 0) + sentence.length > MAX && buf.length) flush();
        buf.push(sentence.trim());
      }
    } else buf.push(line);
  }
  flush();
  return out;
}

const q = (s) => `$q$${String(s).replaceAll("$q$", "")}$q$`;
const sql = ["begin;"];
for (const s of sources) {
  if (!/^https:\/\/([a-z0-9-]+\.)*dlsu\.edu\.ph\//i.test(s.url)) throw new Error(`not a DLSU URL: ${s.url}`);
  sql.push(`insert into dlsu_sources (url, title, as_of, loaded_at) values (${q(s.url)}, ${q(s.title)}, ${q(s.asOf || "")}, now()) on conflict (url) do update set title = excluded.title, as_of = excluded.as_of, loaded_at = now();`);
  sql.push(`delete from dlsu_chunks where source_id = (select id from dlsu_sources where url = ${q(s.url)});`);
  chunk(s.content).forEach((c, i) => {
    sql.push(`insert into dlsu_chunks (source_id, ord, heading, body) select id, ${i}, ${q(c.heading)}, ${q(c.body)} from dlsu_sources where url = ${q(s.url)};`);
  });
}
sql.push("commit;");
process.stdout.write(sql.join("\n") + "\n");
