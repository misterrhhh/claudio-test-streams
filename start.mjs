// Spins up a local RTSP playground for claudio's camera pipeline. One
// mediamtx server publishes everything on `rtsp://localhost:8554/cam<N>`,
// and one ffmpeg process per video loops the file forever into that slot.
//
// Pre-reqs (in PATH or in ./bin/):
//   - mediamtx        https://github.com/bluenviron/mediamtx/releases
//   - ffmpeg          (claudio already requires it; same binary)
//
// Usage:
//   node start.mjs                 # 10 streams: cam1 … cam10
//   node start.mjs --videos foo/   # different video folder
//
// Ctrl+C stops mediamtx + every ffmpeg cleanly.

import { spawn } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { resolve, basename, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── Args ────────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const argVal = (flag, fallback) => {
  const i = args.indexOf(flag);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
};
const videosDir = resolve(argVal("--videos", join(__dirname, "videos")));
const port = Number(argVal("--port", "8554"));

// ── Locate binaries ─────────────────────────────────────────────────────────
const isWin = process.platform === "win32";
const exe = (n) => (isWin ? `${n}.exe` : n);
const localBin = (n) => resolve(__dirname, "bin", exe(n));
const resolveBin = (name) => existsSync(localBin(name)) ? localBin(name) : exe(name);
const mediamtxBin = resolveBin("mediamtx");
const ffmpegBin = resolveBin("ffmpeg");

// ── Discover videos ─────────────────────────────────────────────────────────
if (!existsSync(videosDir) || !statSync(videosDir).isDirectory()) {
  console.error(`Videos dir not found: ${videosDir}`);
  process.exit(1);
}
const VIDEO_EXT = new Set([".mkv", ".mp4", ".mov", ".webm", ".avi", ".ts"]);
const videoFiles = readdirSync(videosDir)
  .filter((f) => VIDEO_EXT.has(extname(f).toLowerCase()))
  // Numeric basename sort so "10" lands after "9", not after "1".
  .sort((a, b) => {
    const an = parseInt(basename(a, extname(a)), 10);
    const bn = parseInt(basename(b, extname(b)), 10);
    if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
    return a.localeCompare(b);
  });
if (videoFiles.length === 0) {
  console.error(`No video files in ${videosDir}`);
  process.exit(1);
}

// ── Process bookkeeping for cleanup ─────────────────────────────────────────
const procs = [];
let shuttingDown = false;
const shutdown = (code = 0) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("\n[fake-streams] shutting down…");
  for (const p of procs) {
    try { p.kill("SIGTERM"); } catch {}
  }
  setTimeout(() => process.exit(code), 600);
};
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

// ── 1. Start mediamtx ───────────────────────────────────────────────────────
// Spawn with cwd set to the binary's folder so mediamtx finds the bundled
// `mediamtx.yml` next to it. Without this, mediamtx looks in our cwd
// (project root), doesn't find a config, and falls back to a stripped-down
// default that rejects every publish with "path is not configured".
console.log(`[fake-streams] starting mediamtx (RTSP :${port})`);
const mediamtxIsLocal = mediamtxBin !== exe("mediamtx"); // resolveBin returned a real path
const mediamtxCwd = mediamtxIsLocal ? dirname(mediamtxBin) : __dirname;
const mediamtx = spawn(mediamtxBin, [], {
  stdio: ["ignore", "inherit", "inherit"],
  shell: false,
  cwd: mediamtxCwd,
});
procs.push(mediamtx);
mediamtx.on("error", (e) => {
  console.error(`[fake-streams] failed to spawn mediamtx (${mediamtxBin}): ${e.message}`);
  console.error(`             download from https://github.com/bluenviron/mediamtx/releases`);
  console.error(`             and put the binary in PATH or ./bin/${exe("mediamtx")}`);
  shutdown(1);
});
mediamtx.on("exit", (code) => {
  if (!shuttingDown) {
    console.error(`[fake-streams] mediamtx exited unexpectedly (code ${code})`);
    shutdown(1);
  }
});

// Give mediamtx a moment to bind sockets before we start pushing — without
// this delay ffmpeg races and hits "connection refused" on the first attempt.
await new Promise((r) => setTimeout(r, 800));

// ── 2. Spawn one ffmpeg per video, looping forever ──────────────────────────
const streams = [];
for (const file of videoFiles) {
  const num = parseInt(basename(file, extname(file)), 10);
  const slot = Number.isFinite(num) ? `cam${num}` : `cam_${basename(file, extname(file))}`;
  const url = `rtsp://localhost:${port}/${slot}`;
  const full = join(videosDir, file);
  // -re paces input at native framerate (so the stream feels live).
  // -stream_loop -1 loops forever.
  // We re-encode to baseline-friendly H.264 (yuv420p / main profile) because
  // claudio's pipeline does `-c:v copy` to HLS, and browsers refuse to
  // decode oddball chroma subsamplings (4:4:4, 10-bit, …) in HLS — VLC will
  // play the source fine but the dashboard preview goes black.
  // ultrafast + zerolatency keep CPU manageable across 10 simultaneous
  // streams. -an drops audio (CS2 captures usually don't carry it).
  const proc = spawn(
    ffmpegBin,
    [
      "-re",
      "-stream_loop", "-1",
      "-i", full,
      "-c:v", "libx264",
      "-preset", "ultrafast",
      "-tune", "zerolatency",
      "-pix_fmt", "yuv420p",
      "-profile:v", "main",
      "-g", "30",
      "-an",
      "-f", "rtsp",
      "-rtsp_transport", "tcp",
      url,
    ],
    { stdio: ["ignore", "ignore", "ignore"], shell: false }
  );
  procs.push(proc);
  streams.push({ slot, url, file });
  proc.on("error", (e) => console.error(`[fake-streams] ${slot} ffmpeg error: ${e.message}`));
  proc.on("exit", (code) => {
    if (!shuttingDown) console.warn(`[fake-streams] ${slot} ffmpeg exited (code ${code})`);
  });
}

// ── 3. Print copy-pasteable URL list ────────────────────────────────────────
console.log("");
console.log("[fake-streams] streams ready:");
for (const s of streams) console.log(`    ${s.slot.padEnd(8)} ${s.url}    ← ${s.file}`);
console.log("");
console.log("[fake-streams] paste any of those into a Cameras slot in claudio.");
console.log("[fake-streams] Ctrl+C to stop everything.");