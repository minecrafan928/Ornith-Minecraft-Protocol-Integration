import fs from "node:fs";
import path from "node:path";

const API = "https://minecraft.wiki" + "/api.php";
const OUT_DIR = "./docs";
const MAX_PAGES = 600;
const BATCH_SIZE = 20;

const CATEGORIES = [
  "Category:Java Edition protocol",
  "Category:Data packs",
  "Category:Commands",
  "Category:Redstone",
  "Category:Enchantments",
  "Category:Effects",
  "Category:Java Edition versions",
  "Category:Gameplay",
  "Category:Technical",
];

async function apiGet(params) {
  const url = new URL(API);
  url.searchParams.set("format", "json");
  url.searchParams.set("formatversion", "2");
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, String(v));
  }
  const res = await fetch(url, {
    headers: { "User-Agent": "local-mc26-rag/1.0 (personal offline docs)" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} on ${url.search}`);
  return res.json();
}

async function listCategoryTitles(cmtitle) {
  const titles = new Array();
  let cmcontinue = null;
  while (titles.length < MAX_PAGES) {
    const params = {
      action: "query",
      list: "categorymembers",
      cmtitle,
      cmnamespace: 0,
      cmtype: "page",
      cmlimit: 500,
    };
    if (cmcontinue) params.cmcontinue = cmcontinue;
    const data = await apiGet(params);
    for (const m of data.query?.categorymembers ?? new Array()) {
      if (!/^(Bedrock|Education|China|Dungeons|Legends|Story Mode|Earth)\b/i.test(m.title)) {
        titles.push(m.title);
      }
    }
    cmcontinue = data.continue?.cmcontinue ?? null;
    if (!cmcontinue) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  return titles;
}

function toFileName(title) {
  return title.replace(/[^a-z0-9._-]+/gi, "_").slice(0, 140) + ".txt";
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const seen = new Set();
for (const cat of CATEGORIES) {
  if (seen.size >= MAX_PAGES) break;
  const found = await listCategoryTitles(cat);
  for (const t of found) {
    if (seen.size >= MAX_PAGES) break;
    seen.add(t);
  }
  console.log(`${cat}: ${found.length} titles (unique total: ${seen.size})`);
}

const todo = Array.from(seen).filter(
  (title) => !fs.existsSync(path.join(OUT_DIR, toFileName(title)))
);
console.log(`Downloading ${todo.length} new pages in batches of ${BATCH_SIZE}...`);

for (let i = 0; i < todo.length; i += BATCH_SIZE) {
  const batch = todo.slice(i, i + BATCH_SIZE);
  const data = await apiGet({
    action: "query",
    redirects: 1,
    prop: "revisions",
    rvprop: "content",
    rvslots: "main",
    titles: batch.join("|"),
  });
  for (const page of data.query?.pages ?? new Array()) {
    if (page.missing) continue;
    const content = page.revisions?.at(0)?.slots?.main?.content ?? "";
    if (!content) continue;
    fs.writeFileSync(
      path.join(OUT_DIR, toFileName(page.title)),
      `# ${page.title}\n\n${content}`,
      "utf8"
    );
  }
  console.log(`Progress: ${Math.min(i + BATCH_SIZE, todo.length)} / ${todo.length}`);
  await new Promise((r) => setTimeout(r, 350));
}

console.log("Done. Next: run `node rag.mjs index`");
