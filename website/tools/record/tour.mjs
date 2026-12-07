// Records the VS Code extension's tour video (packages/vscode/marketplace/tour.mp4 and tour.gif) from an isolated VS Code window.
// Usage:
//   node website/tools/record/tour.mjs record <@vscode/test-electron Code binary> <scratch dir> [beat names]
//   node website/tools/record/tour.mjs cut <scratch dir>
// `record` seeds the demo library in <scratch>/lib (fetch it first with node website/tools/fetchDemoLibrary.mjs <scratch>/lib), then
// records each beat into <scratch>/tour/<beat>.mkv with the speed marks the take set; `cut` plays the beats in order at those speeds
// and writes the MP4 and the GIF. With SHOTS=<dir>, the takes also save screenshots of their steps. Build the extension first.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ffmpeg, framesToVideo } from "./encode.mjs";
import { startScreencast } from "./screencast.mjs";
import { launchHost, WINDOW } from "./vscode/host.mjs";
import { installPointer } from "./vscode/pointer.mjs";
import { seedTour, TOUR_BEATS, TOUR_SETTINGS } from "./vscode/tourTake.mjs";
import { frameWorkbench, pause, SCALE } from "./vscode/workbench.mjs";

const out = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "packages", "vscode", "marketplace");
const FPS = 30;
const MP4_WIDTH = 1600;
const GIF = { width: 1024, fps: 10 };

const [mode, ...rest] = process.argv.slice(2);
if (mode === "record") await record(rest);
else if (mode === "cut") await cut(rest[0]);
else {
  console.error("Usage: node tour.mjs record <Code binary> <scratch dir> [beats] | cut <scratch dir>");
  process.exit(2);
}

/** Records each beat into its own master, with the speed marks of its take beside it. */
async function record([codeBin, scratch, ...names]) {
  const unknown = names.filter((name) => !TOUR_BEATS[name]);
  if (unknown.length > 0) throw new Error(`unknown beats: ${unknown.join(", ")}; known: ${Object.keys(TOUR_BEATS).join(", ")}`);
  const dir = join(scratch, "tour");
  await mkdir(dir, { recursive: true });
  const host = await launchHost({ codeBin, scratch, workspace: "projects/llm-reasoning-notes", settings: TOUR_SETTINGS });
  try {
    await seedTour(host.library);
    await frameWorkbench(host.page);
    // The extension activates and indexes the library in the first seconds.
    await pause(5000);
    let pointer;
    const run = names.length > 0 ? names : Object.keys(TOUR_BEATS);
    // The beats run on one continuous session: each starts where the last ended, and only the first prepares its start off camera.
    for (const [index, name] of run.entries()) {
      if (index === 0) {
        await TOUR_BEATS[name].prepare?.(host.page, host);
        // One drawn pointer for the whole session, so it never jumps between beats.
        pointer = await installPointer(host.page);
      }
      await recordBeat(host, pointer, scratch, dir, name).catch(async (error) => {
        await host.page.screenshot({ path: join(dir, `failed-${name}.png`) });
        throw error;
      });
    }
  } finally {
    await host.stop();
  }
}

async function recordBeat(host, pointer, scratch, dir, name) {
  const beat = TOUR_BEATS[name];
  const { page } = host;
  const framesDir = join(scratch, "frames", `tour-${name}`);
  await rm(framesDir, { recursive: true, force: true });
  await mkdir(framesDir, { recursive: true });
  const cast = await startScreencast(page, framesDir, name, { width: WINDOW.width * SCALE, height: WINDOW.height * SCALE });
  const t0 = Date.now() / 1000;
  // A mark sets the playback speed from now until the next mark: 0 drops the stretch, 1 keeps it, 4 plays it four times faster.
  const marks = [{ at: 0, speed: 1 }];
  const mark = (speed) => marks.push({ at: Date.now() / 1000 - t0, speed });
  let frames;
  try {
    await beat.take(page, pointer, host, mark);
  } finally {
    frames = await cast.stop();
  }
  // The screencast's first frame may come a little after t0; the marks count from that frame.
  const lag = frames.length > 0 ? frames[0].timestamp - t0 : 0;
  const shifted = marks.map((m) => ({ ...m, at: Math.max(0, m.at - lag) }));
  await framesToVideo(frames, join(dir, `${name}.mkv`), 0.2);
  await writeFile(join(dir, `${name}.json`), JSON.stringify({ marks: shifted, end: frames.at(-1).timestamp - frames[0].timestamp }, null, 2));
  console.log(`recorded ${name}: ${frames.length} frames, ${shifted.length} marks`);
}

/** The segments of one beat at their speeds, as ffmpeg filter chains on input `i`; returns the labels and their length in seconds. */
function beatSegments(i, { marks, end }, pace = 1) {
  const kept = marks.map((m, k) => ({ ...m, to: marks[k + 1]?.at ?? end })).filter((m) => m.speed > 0 && m.to - m.at >= 0.04);
  // An input pad feeds one filter only, so the beat's video is split into one copy per kept stretch.
  const chains = [`[${i}:v]split=${kept.length}${kept.map((_, k) => `[in${i}s${k}]`).join("")}`];
  const labels = [];
  let seconds = 0;
  kept.forEach((m, k) => {
    const speed = m.speed * pace;
    const label = `b${i}s${k}`;
    chains.push(`[in${i}s${k}]trim=start=${m.at.toFixed(3)}:end=${m.to.toFixed(3)},setpts=(PTS-STARTPTS)/${speed},fps=${FPS}[${label}]`);
    labels.push(`[${label}]`);
    seconds += (m.to - m.at) / speed;
  });
  return { chains, labels, seconds };
}

/** Joins the recorded beats at their speeds into the tour's MP4, then makes the GIF from it with its own palette. */
async function cut(scratch) {
  const dir = join(scratch, "tour");
  const names = Object.keys(TOUR_BEATS);
  const inputs = [];
  const chains = [];
  const labels = [];
  let clock = 0;
  const timeline = [];
  for (const name of names) {
    const meta = JSON.parse(await readFile(join(dir, `${name}.json`), "utf8").catch(() => "null"));
    if (!meta) { console.log(`no recording of ${name}; left out`); continue; }
    const i = inputs.length / 2;
    inputs.push("-i", join(dir, `${name}.mkv`));
    // A beat's `pace` speeds all of it up at the cut, on top of the speeds its take marked.
    const segments = beatSegments(i, meta, TOUR_BEATS[name].pace);
    chains.push(...segments.chains);
    labels.push(...segments.labels);
    timeline.push({ beat: name, from: clock, to: clock + segments.seconds });
    clock += segments.seconds;
  }
  const graph = [...chains, `${labels.join("")}concat=n=${labels.length}:v=1:a=0,scale=${MP4_WIDTH}:-2:flags=lanczos,format=yuv420p[v]`].join(";");
  await mkdir(out, { recursive: true });
  const mp4 = join(out, "tour.mp4");
  await writeFile(join(dir, "graph.txt"), graph);
  await ffmpeg([...inputs, "-/filter_complex", join(dir, "graph.txt"), "-map", "[v]", "-an", "-c:v", "libx264", "-crf", "24", "-preset", "slow", "-tune", "stillimage", "-movflags", "+faststart", mp4]);
  const palette = join(dir, "palette.png");
  const gifScale = `fps=${GIF.fps},scale=${GIF.width}:-1:flags=lanczos`;
  await ffmpeg(["-i", mp4, "-vf", `${gifScale},palettegen=max_colors=192:stats_mode=diff`, palette]);
  await ffmpeg(["-i", mp4, "-i", palette, "-lavfi", `${gifScale}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`, join(out, "tour.gif")]);
  for (const t of timeline) console.log(`${t.beat}: ${t.from.toFixed(1)}–${t.to.toFixed(1)} s`);
  console.log(`total ${clock.toFixed(1)} s`);
}
