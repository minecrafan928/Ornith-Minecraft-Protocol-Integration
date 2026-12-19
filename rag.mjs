import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";

const OLLAMA = "http://127.0.0.1:11434";
const CHAT_MODEL = "ornith-1.5:9b";
const EMBED_MODEL = "nomic-embed-text";
const DOCS_DIR = "./docs";
const INDEX_FILE = "./index.json";
const MAX_TURNS = 4;
const EMBED_BATCH = 32;
const THINK_CHAR_BUDGET = 3500;

const THINK = !process.argv.includes("nothink");
const FORCE_REINDEX = process.argv.includes("--force");

const STOP_WORDS = new Set([
  "how",
  "the",
  "and",
  "for",
  "with",
  "work",
  "does",
  "what",
  "java",
  "into",
  "when",
  "from",
  "that",
  "this",
  "are",
]);

const ANSI = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  italic: "\x1b[3m",
  underline: "\x1b[4m",
  strike: "\x1b[9m",
  cyan: "\x1b[36m",
  blue: "\x1b[34m",
  yellow: "\x1b[33m",
  green: "\x1b[32m",
  gray: "\x1b[90m",
};

function isAbort(err) {
  return (
    err?.name === "AbortError" ||
    err?.code === "ABORT_ERR" ||
    err?.cause?.name === "AbortError" ||
    err?.cause?.code === "ABORT_ERR"
  );
}

process.on("unhandledRejection", (err) => {
  if (isAbort(err)) return;
  console.error(err);
  process.exit(1);
});

process.on("uncaughtException", (err) => {
  if (isAbort(err)) return;
  console.error(err);
  process.exit(1);
});

function createCharMarkdownStream(write) {
  let prefixBuf = "";
  let decidingPrefix = true;

  let headingLevel = 0;
  let quoteDepth = 0;
  let inFence = false;
  let fenceChar = "";
  let inTableRow = false;
  let isSeparatorRow = false;

  let inInlineCode = false;
  let inBold = false;
  let inItalic = false;
  let inStrike = false;

  let pendingStar = 0;
  let pendingUnder = 0;
  let pendingTilde = 0;
  let prevChar = "\n";

  let linkStage = 0;
  let linkLabel = "";
  let linkUrl = "";

  function activeStyle() {
    if (inFence) return ANSI.green;
    if (inInlineCode) return ANSI.yellow;
    let s = "";
    if (headingLevel === 1) s += ANSI.bold + ANSI.cyan + ANSI.underline;
    else if (headingLevel === 2) s += ANSI.bold + ANSI.cyan;
    else if (headingLevel >= 3) s += ANSI.bold + ANSI.blue;
    else if (quoteDepth > 0) s += ANSI.italic + ANSI.gray;
    if (inBold) s += ANSI.bold;
    if (inItalic) s += ANSI.italic;
    if (inStrike) s += ANSI.strike;
    return s;
  }

  function writeStyled(text) {
    if (!text) return;
    const style = activeStyle();
    write(style ? `${style}${text}${ANSI.reset}` : text);
  }

  function flushPendingMarks(nextChar = " ") {
    if (pendingStar === 1) {
      pendingStar = 0;
      inItalic = !inItalic;
    } else if (pendingStar >= 2) {
      pendingStar = 0;
      inBold = !inBold;
    }

    if (pendingUnder === 1) {
      pendingUnder = 0;
      const wordBoundary = !/[a-z0-9]/i.test(prevChar) || !/[a-z0-9]/i.test(nextChar);
      if (wordBoundary) inItalic = !inItalic;
      else writeStyled("_");
    } else if (pendingUnder >= 2) {
      pendingUnder = 0;
      inBold = !inBold;
    }

    if (pendingTilde === 1) {
      pendingTilde = 0;
      writeStyled("~");
    } else if (pendingTilde >= 2) {
      pendingTilde = 0;
      inStrike = !inStrike;
    }
  }

  function flushLinkFallback() {
    if (linkStage === 1) writeStyled("[" + linkLabel);
    else if (linkStage === 2) writeStyled("[" + linkLabel + "]");
    else if (linkStage === 3) writeStyled("[" + linkLabel + "](" + linkUrl);
    linkStage = 0;
    linkLabel = "";
    linkUrl = "";
  }

  function renderPrefix(raw) {
    const fenceMatch = raw.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const marker = fenceMatch.at(1);
      const rest = fenceMatch.at(2).trim();
      if (!inFence) {
        inFence = true;
        fenceChar = marker.at(0);
        write(`${ANSI.gray}┌─ ${rest || "code"}${ANSI.reset}`);
      } else if (marker.at(0) === fenceChar) {
        inFence = false;
        fenceChar = "";
        write(`${ANSI.gray}└─${ANSI.reset}`);
      }
      decidingPrefix = false;
      prefixBuf = "";
      return;
    }

    if (inFence) {
      write(`${ANSI.gray}│ ${ANSI.reset}`);
      decidingPrefix = false;
      const saved = prefixBuf;
      prefixBuf = "";
      for (const c of saved) writeStyled(c);
      return;
    }

    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(raw)) {
      const width = Math.min(process.stdout.columns || 60, 60);
      write(`${ANSI.gray}${"─".repeat(width)}${ANSI.reset}`);
      decidingPrefix = false;
      prefixBuf = "";
      return;
    }

    const quoteMatch = raw.match(/^(\s*(?:>\s*)+)(.*)$/);
    if (quoteMatch) {
      const marks = (quoteMatch.at(1).match(/>/g) ?? new Array()).length;
      quoteDepth = marks;
      write(`${ANSI.cyan}${"│ ".repeat(marks)}${ANSI.reset}`);
      prefixBuf = quoteMatch.at(2);
      if (!prefixBuf) {
        decidingPrefix = false;
        return;
      }
      renderPrefix(prefixBuf);
      return;
    }

    const headingMatch = raw.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      headingLevel = headingMatch.at(1).length;
      decidingPrefix = false;
      const tail = headingMatch.at(2);
      prefixBuf = "";
      for (const c of tail) processInlineChar(c);
      return;
    }

    const taskMatch = raw.match(/^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/);
    if (taskMatch) {
      const checked = taskMatch.at(2).toLowerCase() === "x";
      const box = checked ? `${ANSI.green}[✓]${ANSI.reset}` : `${ANSI.gray}[ ]${ANSI.reset}`;
      write(`${taskMatch.at(1)}${box} `);
      decidingPrefix = false;
      const tail = taskMatch.at(3);
      prefixBuf = "";
      for (const c of tail) processInlineChar(c);
      return;
    }

    const bulletMatch = raw.match(/^(\s*)[-*+]\s+(.*)$/);
    if (bulletMatch) {
      const glyph = bulletMatch.at(1).length >= 2 ? "◦" : "•";
      write(`${bulletMatch.at(1)}${ANSI.cyan}${glyph}${ANSI.reset} `);
      decidingPrefix = false;
      const tail = bulletMatch.at(2);
      prefixBuf = "";
      for (const c of tail) processInlineChar(c);
      return;
    }

    const numMatch = raw.match(/^(\s*)(\d+[.)])\s+(.*)$/);
    if (numMatch) {
      write(`${numMatch.at(1)}${ANSI.cyan}${numMatch.at(2)}${ANSI.reset} `);
      decidingPrefix = false;
      const tail = numMatch.at(3);
      prefixBuf = "";
      for (const c of tail) processInlineChar(c);
      return;
    }

    if (/^\s*\|/.test(raw)) {
      inTableRow = true;
      isSeparatorRow = /^[\s|:\-]+$/.test(raw);
      decidingPrefix = false;
      const saved = raw.replace(/^\s*\|/, "");
      prefixBuf = "";
      if (isSeparatorRow) {
        write(
          `${ANSI.gray}├${saved.replace(/-/g, "─").replace(/\|/g, "┼").replace(/:/g, "─")}${ANSI.reset}`
        );
      } else {
        write(`${ANSI.gray}│${ANSI.reset} `);
        for (const c of saved) processInlineChar(c);
      }
      return;
    }

    decidingPrefix = false;
    const saved = prefixBuf;
    prefixBuf = "";
    for (const c of saved) processInlineChar(c);
  }

  function processInlineChar(ch) {
    if (inFence) {
      writeStyled(ch);
      prevChar = ch;
      return;
    }

    if (inTableRow && isSeparatorRow) {
      if (ch === "|") write(`${ANSI.gray}┼${ANSI.reset}`);
      else if (ch === "-" || ch === ":") write(`${ANSI.gray}─${ANSI.reset}`);
      else write(`${ANSI.gray}${ch}${ANSI.reset}`);
      prevChar = ch;
      return;
    }

    if (inTableRow && ch === "|" && !inInlineCode && linkStage === 0) {
      flushPendingMarks(" ");
      write(` ${ANSI.gray}│${ANSI.reset} `);
      prevChar = ch;
      return;
    }

    if (!inInlineCode && linkStage !== 0) {
      if (linkStage === 1) {
        if (ch === "]") linkStage = 2;
        else linkLabel += ch;
        prevChar = ch;
        return;
      }
      if (linkStage === 2) {
        if (ch === "(") {
          linkStage = 3;
          prevChar = ch;
          return;
        }
        flushLinkFallback();
      } else if (linkStage === 3) {
        if (ch === ")") {
          const safeUrl = linkUrl.trim();
          const styledLabel = `${ANSI.underline}${ANSI.blue}${linkLabel}${ANSI.reset}`;
          if (/^https?:\/\//i.test(safeUrl)) {
            write(`\x1b]8;;${safeUrl}\x07${styledLabel}\x1b]8;;\x07`);
          } else {
            write(styledLabel);
          }
          linkStage = 0;
          linkLabel = "";
          linkUrl = "";
          prevChar = ch;
          return;
        }
        linkUrl += ch;
        prevChar = ch;
        return;
      }
    }

    if (ch === "`") {
      flushPendingMarks("`");
      inInlineCode = !inInlineCode;
      prevChar = ch;
      return;
    }

    if (inInlineCode) {
      writeStyled(ch);
      prevChar = ch;
      return;
    }

    if (ch === "[") {
      flushPendingMarks("[");
      linkStage = 1;
      linkLabel = "";
      linkUrl = "";
      prevChar = ch;
      return;
    }

    if (ch === "*") {
      pendingStar += 1;
      if (pendingStar === 2) {
        pendingStar = 0;
        inBold = !inBold;
      }
      prevChar = ch;
      return;
    }

    if (ch === "_") {
      const prevIsWord = /[a-z0-9]/i.test(prevChar);
      if (prevIsWord && pendingUnder === 0) {
        writeStyled("_");
        prevChar = ch;
        return;
      }
      pendingUnder += 1;
      if (pendingUnder === 2) {
        pendingUnder = 0;
        inBold = !inBold;
      }
      prevChar = ch;
      return;
    }

    if (ch === "~") {
      pendingTilde += 1;
      if (pendingTilde === 2) {
        pendingTilde = 0;
        inStrike = !inStrike;
      }
      prevChar = ch;
      return;
    }

    flushPendingMarks(ch);
    writeStyled(ch);
    prevChar = ch;
  }

  function finishLine() {
    if (decidingPrefix && prefixBuf.length > 0) {
      renderPrefix(prefixBuf);
    }
    flushPendingMarks("\n");
    flushLinkFallback();
    headingLevel = 0;
    quoteDepth = 0;
    inTableRow = false;
    isSeparatorRow = false;
    decidingPrefix = true;
    prefixBuf = "";
    prevChar = "\n";
  }

  function emitChar(ch) {
    if (ch === "\r") return;

    if (ch === "\n") {
      finishLine();
      write("\n");
      return;
    }

    if (decidingPrefix) {
      prefixBuf += ch;
      const looksLikePrefix =
        /^(\s*(`{1,3}|~{1,3})|\s*[-*_]{1,3}$|\s*(>\s*)+|#{1,6}$|\s*[-*+]$|\s*[-*+]\s+\[[ xX]?$|\s*\d+[.)]?$|\s*\|)/.test(
          prefixBuf
        );
      if (!looksLikePrefix || prefixBuf.length >= 12) {
        renderPrefix(prefixBuf);
      }
      return;
    }

    processInlineChar(ch);
  }

  return {
    push(token) {
      for (const ch of token) emitChar(ch);
    },
    end() {
      finishLine();
      if (inFence) {
        write(`\n${ANSI.gray}└─${ANSI.reset}`);
        inFence = false;
      }
      inInlineCode = false;
      inBold = false;
      inItalic = false;
      inStrike = false;
      write(ANSI.reset);
    },
  };
}

function cleanChunk(s) {
  return s
    .replace(/\{\{=\}\}/g, "=")
    .replace(/\{\{cd\|([^}|]+)[^}]*\}\}/g, "`$1`")
    .replace(/\[\[(?:[^|\]]+\|)?([^\]]+)\]\]/g, "$1");
}

function chunkByHeadings(text, maxSize = 1350, overlap = 180) {
  const cleaned = cleanChunk(text);
  const sections = cleaned.split(/\n(?=#{1,4}\s+|={2,4}\s*[^=]+\s*={2,4})/);
  const chunks = new Array();

  for (const rawSection of sections) {
    const section = rawSection.trim();
    if (!section) continue;
    if (section.length <= maxSize) {
      chunks.push(section);
      continue;
    }
    const headerLine = section.split("\n").at(0) ?? "";
    for (let i = 0; i < section.length; i += maxSize - overlap) {
      const slice = section.slice(i, i + maxSize).trim();
      if (!slice) continue;
      chunks.push(i === 0 ? slice : `${headerLine}\n${slice}`);
    }
  }
  return chunks;
}

function walk(dir) {
  let out = new Array();
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out = out.concat(walk(full));
    else if (/\.(md|txt|json)$/i.test(entry.name)) out.push(full);
  }
  return out;
}

async function embedBatch(inputs, signal) {
  const res = await fetch(`${OLLAMA}/api/embed`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({
      model: EMBED_MODEL,
      input: inputs,
      keep_alive: "30m",
      options: { num_ctx: 2048, num_batch: 1024, num_gpu: 99 },
    }),
  });
  if (!res.ok) throw new Error(await res.text());
  const data = await res.json();
  return data.embeddings;
}

function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a.at(i) * b.at(i);
    na += a.at(i) * a.at(i);
    nb += b.at(i) * b.at(i);
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

function hybridRank(items, qVec, q, limit) {
  const terms = Array.from(
    new Set(
      q
        .toLowerCase()
        .match(/[a-z0-9_.:-]{2,}/g)
        ?.filter((w) => !STOP_WORDS.has(w)) ?? new Array()
    )
  );

  const scored = items.map((it, idx) => {
    const hay = `${it.file}\n${it.chunk}`.toLowerCase();
    let lexScore = 0;
    for (const term of terms) {
      if (!hay.includes(term)) continue;
      const isIdent = term.includes("_") || term.includes(":") || term.includes(".");
      lexScore += isIdent ? 3.5 : 1.0;
      if (it.file.toLowerCase().includes(term)) lexScore += 0.8;
    }
    return {
      idx,
      it,
      hay,
      vecScore: cosine(qVec, it.vec),
      lexScore,
    };
  });

  const vecOrder = scored.slice().sort((a, b) => b.vecScore - a.vecScore);
  const lexOrder = scored.slice().sort((a, b) => b.lexScore - a.lexScore);

  const rrf = new Float64Array(items.length);
  const k = 40;
  const cap = Math.min(250, scored.length);

  for (let r = 0; r < cap; r++) {
    rrf[vecOrder.at(r).idx] += 1 / (k + r + 1);
    if (lexOrder.at(r).lexScore > 0) {
      rrf[lexOrder.at(r).idx] += 1.25 / (k + r + 1);
    }
  }

  for (const row of scored) {
    const base = path.basename(row.it.file).toLowerCase();
    if (base.startsWith("00_")) rrf[row.idx] += 0.025;
    if (/pre-1\.14|before 1\.14|prior to 1\.14|22 msbs|0x3fffff/.test(row.hay)) {
      rrf[row.idx] -= 0.03;
    }
  }

  return scored
    .slice()
    .sort((a, b) => rrf[b.idx] - rrf[a.idx])
    .slice(0, limit)
    .map((row) => row.it);
}

async function buildIndex() {
  fs.mkdirSync(DOCS_DIR, { recursive: true });
  const existing =
    !FORCE_REINDEX && fs.existsSync(INDEX_FILE)
      ? JSON.parse(fs.readFileSync(INDEX_FILE, "utf8"))
      : new Array();

  const byFile = new Map();
  for (const row of existing) {
    if (!byFile.has(row.file)) byFile.set(row.file, new Array());
    byFile.get(row.file).push(row);
  }

  const files = walk(DOCS_DIR);
  const items = new Array();
  const pending = new Array();
  let skipped = 0;
  let added = 0;

  async function flushPending() {
    if (pending.length === 0) return;
    const vecs = await embedBatch(pending.map((p) => `search_document: ${p.chunk}`));
    for (let j = 0; j < pending.length; j++) {
      const p = pending.at(j);
      items.push({ file: p.file, mtime: p.mtime, chunk: p.chunk, vec: vecs.at(j) });
    }
    pending.length = 0;
  }

  for (const file of files) {
    const mtime = fs.statSync(file).mtimeMs;
    const prev = byFile.get(file);
    if (prev && prev.at(0)?.mtime === mtime) {
      for (const r of prev) items.push(r);
      skipped += 1;
      continue;
    }

    const chunks = chunkByHeadings(fs.readFileSync(file, "utf8"));
    added += 1;
    for (const chunk of chunks) {
      pending.push({ file, mtime, chunk });
      if (pending.length >= EMBED_BATCH) {
        await flushPending();
      }
    }
    console.log(`Queued ${file} (${chunks.length} chunks)`);
  }
  await flushPending();

  fs.writeFileSync(INDEX_FILE, JSON.stringify(items));
  console.log(`Done: ${added} updated, ${skipped} cached, ${items.length} total chunks.`);
}

async function chat() {
  const items = JSON.parse(fs.readFileSync(INDEX_FILE, "utf8"));
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const history = new Array();
  let activeController = null;

  rl.on("SIGINT", () => {
    if (activeController) {
      activeController.abort();
      activeController = null;
      return;
    }
    rl.close();
  });

  console.log(
    `Model: ${CHAT_MODEL} | Thinking: ${THINK ? "ON (live)" : "OFF"} | Chunks: ${items.length} | RRF + Overrides`
  );

  while (true) {
    let q;
    try {
      q = (await rl.question("\n> ")).trim();
    } catch (err) {
      if (isAbort(err)) break;
      throw err;
    }
    if (!q || q === "exit") break;
    if (q === "clear") {
      history.length = 0;
      console.log(`${ANSI.gray}Memory cleared.${ANSI.reset}`);
      continue;
    }

    const controller = new AbortController();
    activeController = controller;
    const md = createCharMarkdownStream((s) => process.stdout.write(s));
    let fullReply = "";
    let inThinking = false;
    let startedContent = false;

    try {
      const vecs = await embedBatch(new Array(`search_query: ${q}`), controller.signal);
      const top = hybridRank(items, vecs.at(0), q, THINK ? 4 : 6);

      const context = top
        .map((t, i) => `[${i + 1} | ${t.file}]\n${cleanChunk(t.chunk)}`)
        .join("\n\n");

      async function runTurn(useThink, signal) {
        const res = await fetch(`${OLLAMA}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal,
          body: JSON.stringify({
            model: CHAT_MODEL,
            stream: true,
            think: useThink,
            keep_alive: "30m",
            options: {
              num_ctx: 6144,
              num_batch: 512,
              num_gpu: 99,
              num_predict: -1,
              temperature: 0.1,
            },
            messages: [
              {
                role: "system",
                content:
                  "Answer Minecraft Java 26.3/26.4 questions using the retrieved reference chunks first. Prioritize verified override chunks (`00_*`) and modern 1.14+ / 26.x specs over legacy pre-1.14 notes. Clientbound = S -> C (server sends); Serverbound = C -> S (client sends). Verify each packet's sender and bit shifts before writing, keep reasoning concise, and never invent missing packet IDs or method signatures.",
              },
              ...history.slice(useThink ? -4 : -MAX_TURNS * 2),
              {
                role: "user",
                content: `Reference chunks:\n${context}\n\nQuestion: ${q}`,
              },
            ],
          }),
        });
        if (!res.ok) throw new Error(await res.text());

        const decoder = new TextDecoder();
        let buf = "";
        let thinkingChars = 0;

        for await (const raw of res.body) {
          buf += decoder.decode(raw, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";

          for (const line of lines) {
            if (!line.trim()) continue;
            const chunk = JSON.parse(line);
            const msg = chunk.message;
            if (!msg) continue;

            if (msg.thinking) {
              thinkingChars += msg.thinking.length;
              if (!inThinking) {
                process.stdout.write(`\n${ANSI.gray}[thinking]\n`);
                inThinking = true;
              }
              process.stdout.write(msg.thinking);
              if (useThink && !startedContent && thinkingChars > THINK_CHAR_BUDGET) {
                return "looped";
              }
            }

            if (msg.content) {
              if (inThinking && !startedContent) {
                process.stdout.write(`\n[/thinking]${ANSI.reset}\n\n`);
                inThinking = false;
              } else if (!startedContent) {
                process.stdout.write("\n");
              }
              startedContent = true;
              fullReply += msg.content;
              md.push(msg.content);
            }
          }
        }
        return "done";
      }

      const status = await runTurn(THINK, controller.signal);
      if (status === "looped") {
        process.stdout.write(`\n[/thinking — budget hit, answering directly]${ANSI.reset}\n`);
        inThinking = false;
        fullReply = "";
        await runTurn(false, controller.signal);
      }

      if (inThinking) process.stdout.write(`${ANSI.reset}\n`);
      md.end();
      process.stdout.write("\n");

      history.push({ role: "user", content: q });
      history.push({ role: "assistant", content: fullReply });
      if (history.length > MAX_TURNS * 2) {
        history.splice(0, history.length - MAX_TURNS * 2);
      }
    } catch (err) {
      if (isAbort(err)) {
        process.stdout.write(ANSI.reset + "\n");
      } else {
        throw err;
      }
    } finally {
      activeController = null;
    }
  }
  rl.close();
}

try {
  if (process.argv.at(2) === "index") await buildIndex();
  else await chat();
} catch (err) {
  if (!isAbort(err)) throw err;
}
