// Sample Pack Studio (Max for Live) engine v1.0. Runs in [node.script], ships with Live Suite.
// Same rules as sample-pack-tool-v1.0.py: copy only (never move/rename/edit a source file),
// licensed sounds excluded by default, any pack that includes them is *_PERSONAL-USE-ONLY.
// Self-test outside Max:  node sample-pack-device-engine-v1.0.js --selftest
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");

const OUT_ROOT = path.join(os.homedir(), "Music", "Sample Pack Studio");
const BOUNCE_DIR = path.join(OUT_ROOT, "_bounces");
const LICENSED_LIST = path.join(OUT_ROOT, "licensed-list.txt"); // optional, one fragment per line

const CATEGORY_RULES = [
  ["Kick", ["kick", "kck", "bassdrum", "bass drum", "bd "]],
  ["Snare", ["snare", "snr", "rim"]],
  ["Clap", ["clap"]],
  ["Hats", ["hat", "hh", "cymbal", "ride", "shaker"]],
  ["Percussion", ["perc", "tom", "conga", "bongo", "drum", "hit"]],
  ["Bass", ["bass", "sub", "808"]],
  ["Vocals", ["vox", "vocal", "voice", "chop"]],
  ["FX", ["fx", "riser", "impact", "sweep", "noise", "foley", "uplift", "downlift"]],
  ["Synth", ["synth", "lead", "pad", "keys", "pluck", "arp", "chord", "stab"]],
];

// The Live API has no Ableton Pack name, so installed Packs are caught by folder ("factory packs").
const DEFAULT_LICENSED = ["splice", "spitfire", "xlnt", "ableton/live packs", "factory packs",
  "core library", "loopmasters", "sample magic", "output arcade"];

const PERSONAL_WARNING =
  "THIS PACK CONTAINS LICENSED LIBRARY SOUNDS.\n" +
  "It is for PERSONAL USE ONLY. Do not sell it, share it, give it away, or put any of\n" +
  "these sounds into another product, sample pack, preset bank or download.\n" +
  "Licensed files are marked licensed=yes in manifest.csv.";

const ORIGINAL_NOTE =
  "No licensed library sounds are included. Every file came from your own project.\n" +
  "Check manifest.csv before selling: anything you did not make yourself must be removed.\n" +
  "The tool can tell licensed files by path and device name, not by who made a sound.\n" +
  "Bounced stems carry whatever their instruments play: check third-party synth presets yourself.";

function keywords() {
  let words = DEFAULT_LICENSED.slice();
  if (fs.existsSync(LICENSED_LIST)) {
    words = words.concat(fs.readFileSync(LICENSED_LIST, "utf8").split("\n")
      .map((l) => l.trim().toLowerCase()).filter((l) => l && !l.startsWith("#")));
  }
  return words;
}

function categorize(...texts) {
  const blob = texts.filter(Boolean).join(" ").toLowerCase();
  for (const [cat, words] of CATEGORY_RULES) if (words.some((w) => blob.includes(w))) return cat;
  return "Review";
}

function md5(p) {
  return crypto.createHash("md5").update(fs.readFileSync(p)).digest("hex");
}

function wavSeconds(p) {
  if (!p.toLowerCase().endsWith(".wav")) return "";
  try {
    const fd = fs.openSync(p, "r");
    const head = Buffer.alloc(65536);
    const n = fs.readSync(fd, head, 0, head.length, 0);
    fs.closeSync(fd);
    let off = 12, byteRate = 0;
    while (off + 8 <= n) {
      const id = head.toString("ascii", off, off + 4), size = head.readUInt32LE(off + 4);
      if (id === "fmt ") byteRate = head.readUInt32LE(off + 16);
      if (id === "data" && byteRate) return Math.round((Math.min(size, fs.statSync(p).size - off - 8) / byteRate) * 100) / 100;
      off += 8 + size + (size % 2);
    }
  } catch (e) { /* unreadable header: leave blank, like the Python engine */ }
  return "";
}

function slugify(t) {
  return (t || "").replace(/[^A-Za-z0-9 _-]/g, "").trim().replace(/\s+/g, "-") || "Sample-Pack";
}

// Default pack name: the folder that holds the project's "Samples" folder, minus " Project".
function guessPackName(clips) {
  const counts = {};
  for (const c of clips) {
    const parts = (c.path || "").split("/"), i = parts.indexOf("Samples");
    if (i > 0) counts[parts[i - 1]] = (counts[parts[i - 1]] || 0) + 1;
  }
  const best = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
  return best ? best.replace(/\s+Project$/i, "") : "Sample Pack";
}

// manifest: {clips:[{track,clip,beats,loop_on,path}], bounces:[{track,path,sources:[device names, sample paths]}], include_licensed}
function buildRows(manifest) {
  const kw = keywords(), include = !!manifest.include_licensed;
  const rows = [], missing = [];
  const seenPaths = {}, seenSizes = {}, digests = {};
  // [].concat: a Max dict turns one-item arrays into a single value.
  const items = [].concat(manifest.clips || []).map((c) => Object.assign({ kind: "clip" }, c))
    .concat([].concat(manifest.bounces || []).map((b) => Object.assign({ kind: "bounce", clip: "bounce" }, b)));
  for (const c of items) {
    const src = c.path;
    if (!src || !fs.existsSync(src)) { missing.push(c); continue; }
    const name = path.basename(src);
    // Clips: check the file path. Bounces: check the track's device names and Simpler sample paths.
    let reason = "";
    for (const t of c.kind === "clip" ? [src] : [].concat(c.sources || [])) {
      const k = kw.find((w) => t.toLowerCase().includes(w));
      if (k) { reason = (c.kind === "clip" ? "path matched: " : "device/sample matched: ") + k + (c.kind === "clip" ? "" : " (" + t + ")"); break; }
    }
    const type = c.kind === "bounce" ? "stem" : (c.loop_on || c.beats > 4 ? "loop" : "oneshot");
    const row = {
      category: categorize(c.track, c.clip, c.kind === "bounce" ? "" : name), type,
      source_track: c.track || "", source_clip: c.clip || "", source_file: src,
      seconds: wavSeconds(src), licensed: reason ? "yes" : "no", licensed_reason: reason,
      dest_name: "", action: "", _src: src,
    };
    rows.push(row);
    if (reason && !include) { row.action = "excluded (licensed)"; continue; }
    // Same path = same file. Same size = only then hash, to keep it fast.
    if (seenPaths[src]) { row.action = "duplicate of " + seenPaths[src]; continue; }
    const size = fs.statSync(src).size, same = (seenSizes[size] = seenSizes[size] || []);
    let dupOf = "";
    if (same.length) {
      const d = md5(src);
      for (const o of same) {
        if (!digests[o]) digests[o] = md5(o);
        if (digests[o] === d) { dupOf = path.basename(o); break; }
      }
      digests[src] = d;
    }
    same.push(src);
    seenPaths[src] = name;
    row.action = dupOf ? "duplicate of " + dupOf : "copy";
  }
  return { rows, missing };
}

function nameFiles(rows, slug) {
  const counters = {};
  const sorted = rows.filter((r) => r.action === "copy").sort((a, b) =>
    [a.category, a.type, a.source_track, a.source_clip].join("\u0000")
      .localeCompare([b.category, b.type, b.source_track, b.source_clip].join("\u0000")));
  for (const r of sorted) {
    const key = r.category + "/" + r.type;
    counters[key] = (counters[key] || 0) + 1;
    r.dest_name = `${slug}-${r.category.toLowerCase()}-${r.type}-${String(counters[key]).padStart(3, "0")}${path.extname(r._src).toLowerCase()}`;
  }
  return sorted;
}

function summarize(manifest) {
  const { rows, missing } = buildRows(manifest);
  const copy = rows.filter((r) => r.action === "copy");
  const byCat = {};
  for (const r of copy) byCat[r.category + " " + r.type] = (byCat[r.category + " " + r.type] || 0) + 1;
  const licFiles = {};
  for (const r of rows) if (r.licensed === "yes") licFiles[path.basename(r._src)] = r.licensed_reason;
  return {
    rows, missing, copy, byCat, licFiles,
    personal: !!manifest.include_licensed && copy.some((r) => r.licensed === "yes"),
    packName: manifest.pack_name || guessPackName([].concat(manifest.clips || [])),
  };
}

function csvCell(v) {
  const s = String(v === undefined ? "" : v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function build(manifest, outRoot) {
  const s = summarize(manifest);
  const slug = slugify(s.packName);
  const base = slug + (s.personal ? "_PERSONAL-USE-ONLY" : "");
  let dest = path.join(outRoot, base), n = 2;
  while (fs.existsSync(dest)) dest = path.join(outRoot, `${base}-${n++}`); // never write over an older pack
  const named = nameFiles(s.rows, slug);
  for (const r of named) {
    fs.mkdirSync(path.join(dest, r.category), { recursive: true });
    // COPYFILE_EXCL: fail rather than overwrite anything. The source is only read.
    fs.copyFileSync(r._src, path.join(dest, r.category, r.dest_name), fs.constants.COPYFILE_EXCL);
  }
  fs.mkdirSync(dest, { recursive: true });
  const fields = ["dest_name", "category", "type", "seconds", "licensed", "licensed_reason",
    "source_track", "source_clip", "source_file", "action"];
  fs.writeFileSync(path.join(dest, "manifest.csv"),
    [fields.join(",")].concat(s.rows.map((r) => fields.map((f) => csvCell(r[f])).join(","))).join("\n") + "\n");
  fs.writeFileSync(path.join(dest, "live-manifest.json"), JSON.stringify(manifest, null, 2));
  const counts = Object.keys(s.byCat).sort().map((k) => `  ${k.replace(" ", " / ")}: ${s.byCat[k]}`);
  fs.writeFileSync(path.join(dest, "README.txt"), [s.packName,
    `Built ${new Date().toISOString().slice(0, 10)} with Sample Pack Studio (Max for Live)`, "",
    s.personal ? PERSONAL_WARNING : ORIGINAL_NOTE, "", "Contents:"].concat(counts).join("\n") + "\n");
  return Object.assign(s, { dest });
}

function report(s) {
  return {
    pack: s.packName, toCopy: s.copy.length, missing: s.missing.length,
    licensed: Object.keys(s.licFiles).map((f) => ({ file: f, reason: s.licFiles[f] })),
    excluded: s.rows.filter((r) => r.action === "excluded (licensed)").length,
    duplicates: s.rows.filter((r) => r.action.startsWith("duplicate")).length,
    personal: s.personal, byCat: s.byCat, dest: s.dest || "",
  };
}

// ---- Max wiring ----
let max = null;
try { max = require("max-api"); } catch (e) { /* not inside Max: self-test / module use */ }

if (max) {
  fs.mkdirSync(BOUNCE_DIR, { recursive: true });
  const send = (sel, obj) => max.outlet(sel, JSON.stringify(obj));
  // The manifest comes in a named Max dict: 2000+ clips is too long for one Max message.
  max.addHandler("plan", async (dictName) => {
    try { send("planned", report(summarize(await max.getDict(dictName)))); } catch (e) { send("failed", { msg: String(e.message || e) }); }
  });
  max.addHandler("build", async (dictName) => {
    try {
      const m = await max.getDict(dictName);
      const s = build(m, OUT_ROOT);
      // Bounces are our own temp recordings in _bounces (never project files): clear them once copied.
      for (const b of [].concat(m.bounces || [])) if (b.path && b.path.startsWith(BOUNCE_DIR + path.sep)) fs.rmSync(b.path, { force: true });
      send("built", report(s));
    } catch (e) { send("failed", { msg: String(e.message || e) }); }
  });
  max.addHandler("reveal", (p) => execFile("open", [p && p.startsWith(OUT_ROOT) ? p : OUT_ROOT]));
  max.addHandler("log", (...a) => fs.appendFileSync(path.join(OUT_ROOT, "sample-pack-studio.log"), new Date().toISOString() + " " + a.join(" ") + "\n"));
  const hello = () => {
    max.outlet("ui_url", require("url").pathToFileURL(path.join(__dirname, "sample-pack-device-ui-v1.0.html")).href);
    send("paths", { out: OUT_ROOT, bounces: BOUNCE_DIR });
  };
  max.addHandler("hello", hello); // js asks again once the Live API is ready
  hello();
}

module.exports = { categorize, slugify, guessPackName, buildRows, summarize, build, wavSeconds, report };

// ---- Self-test ----
if (require.main === module && process.argv.includes("--selftest")) {
  const assert = require("assert");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sps-"));
  const proj = path.join(tmp, "Song Project", "Samples");
  const lib = path.join(tmp, "Splice", "pack");
  fs.mkdirSync(proj, { recursive: true }); fs.mkdirSync(lib, { recursive: true });
  const wav = (p, secs) => { // 16-bit mono 1 kHz
    const data = Buffer.alloc(secs * 2000), h = Buffer.alloc(44);
    h.write("RIFF", 0); h.writeUInt32LE(36 + data.length, 4); h.write("WAVEfmt ", 8);
    h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(1000, 24);
    h.writeUInt32LE(2000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(data.length, 40);
    fs.writeFileSync(p, Buffer.concat([h, data]));
  };
  wav(path.join(proj, "kick.wav"), 1);
  wav(path.join(proj, "kick copy.wav"), 1);          // same bytes, other name -> duplicate
  wav(path.join(proj, "pad loop.wav"), 3);
  wav(path.join(lib, "snare.wav"), 2);               // licensed by path
  const bounce = path.join(tmp, "bounce.wav"); wav(bounce, 4);
  const before = fs.readdirSync(proj).map((f) => [f, fs.statSync(path.join(proj, f)).mtimeMs]);
  const m = {
    clips: [
      { track: "Drums", clip: "Kick", beats: 1, loop_on: false, path: path.join(proj, "kick.wav") },
      { track: "Drums", clip: "Kick", beats: 1, loop_on: false, path: path.join(proj, "kick copy.wav") },
      { track: "Keys", clip: "Pad", beats: 16, loop_on: true, path: path.join(proj, "pad loop.wav") },
      { track: "Drums", clip: "Snare", beats: 1, loop_on: false, path: path.join(lib, "snare.wav") },
      { track: "Gone", clip: "x", beats: 1, loop_on: false, path: path.join(proj, "missing.wav") },
    ],
    bounces: [{ track: "Bass Synth", path: bounce, sources: ["Wavetable", "Basic Saw"] }],
  };
  assert.strictEqual(guessPackName(m.clips), "Song");
  assert.strictEqual(categorize("Keys", "Pad"), "Synth");
  assert.strictEqual(wavSeconds(bounce), 4);
  const out = path.join(tmp, "out");
  const s = build(m, out);
  assert.ok(!s.personal && !s.dest.includes("PERSONAL"));
  assert.deepStrictEqual(Object.keys(s.byCat).sort(), ["Bass stem", "Kick oneshot", "Synth loop"]);
  assert.strictEqual(s.missing.length, 1);
  assert.ok(fs.existsSync(path.join(s.dest, "Bass", "Song-bass-stem-001.wav")));
  assert.ok(!fs.existsSync(path.join(s.dest, "Snare")), "licensed must be excluded by default");
  const s2 = build(Object.assign({}, m, { include_licensed: true }), out);
  assert.ok(s2.dest.endsWith("Song_PERSONAL-USE-ONLY"));
  assert.ok(fs.readFileSync(path.join(s2.dest, "README.txt"), "utf8").includes("PERSONAL USE ONLY"));
  assert.ok(fs.existsSync(path.join(s2.dest, "Snare", "Song-snare-oneshot-001.wav")));
  const lb = buildRows({ bounces: [{ track: "Strings", path: bounce, sources: ["Spitfire LABS"] }] });
  assert.strictEqual(lb.rows[0].action, "excluded (licensed)");
  const s3 = build(m, out);
  assert.ok(s3.dest.endsWith("Song-2"), "second build must not overwrite the first");
  const after = fs.readdirSync(proj).map((f) => [f, fs.statSync(path.join(proj, f)).mtimeMs]);
  assert.deepStrictEqual(after, before, "source files must be untouched");
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log("selftest OK");
}
