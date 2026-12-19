import { Context, Data, Duration, Effect, FileSystem, Layer, Path, Semaphore } from "effect";
import { refuse, type UserError } from "../commands/command.ts";
import { PEAKS } from "../web/rpc.ts";

// Sounds are made with ffmpeg, which the Nix package puts on the bot's PATH.
// Whatever a member uploads comes out the same way: mono Opus at 48 kHz in
// WebM, the way fluxer.js plays it, without the silence it starts with, at
// an even loudness, so no sound drowns out the others.

/** One ffmpeg job at a time is all a small server should do; the rest wait. */
const MAX_RUNNING = 1;
/** Beyond this many waiting, the bot says it's busy instead of queueing more. */
const MAX_WAITING = 4;
/** Backstop for a file that would otherwise take too long to read. */
const TIMEOUT = Duration.minutes(5);

/** The output is decoded at 8 kHz for the waveform, so a ms is 8 samples. */
const SAMPLES_PER_MS = 8;
/** Quieter than this at its loudest, a part of a file is silence, not a sound. */
const SILENT = 100;
/** Bounded bin count for streaming peak analysis (16 KiB fixed, regardless of clip length). */
const PEAK_BINS = 8192;
const IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/**
 * Builds the ffmpeg audio filter chain from the member's edit options.
 * Downmixing to mono first keeps `silenceremove`, `loudnorm`, and edit
 * filters on one channel and measures loudness on the mono signal that
 * actually ships. When `maxSeconds > 0`, `atrim` cuts before fade-out so
 * the fade lands at the actual end of the clip.
 */
function buildFilter(trim: Trim, estimatedMs: number): string {
  const filters: string[] = ["aformat=channel_layouts=mono"];
  if (trim.trimSilence !== false) {
    filters.push("silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.05");
  }
  if (trim.normalize !== false) {
    filters.push("loudnorm=I=-16:TP=-1.5:LRA=11");
  }
  const volume = trim.volume ?? 1;
  if (Math.abs(volume - 1) > 1e-3) {
    filters.push(`volume=${volume.toFixed(4)}`);
  }
  if (trim.maxSeconds > 0) {
    filters.push(`atrim=0:${trim.maxSeconds}`, "asetpts=PTS-STARTPTS");
  }
  const fadeInMs = trim.fadeInMs ?? 0;
  if (fadeInMs > 0) {
    filters.push(`afade=t=in:st=0:d=${(fadeInMs / 1000).toFixed(3)}`);
  }
  const fadeOutMs = trim.fadeOutMs ?? 0;
  if (fadeOutMs > 0) {
    const fadeOutSec = (fadeOutMs / 1000).toFixed(3);
    if (estimatedMs <= 120_000) {
      // Reversing puts the end at t=0, exact even when leading silence was stripped.
      filters.push("areverse", `afade=t=in:st=0:d=${fadeOutSec}`, "areverse");
    } else if (Number.isFinite(estimatedMs)) {
      const startSec = Math.max(0, (estimatedMs - fadeOutMs) / 1000).toFixed(3);
      filters.push(`afade=t=out:st=${startSec}:d=${fadeOutSec}`);
    }
  }
  filters.push("aresample=48000");
  return filters.join(",");
}

const SETUP_TROUBLE = "The bot isn't set up to make sounds; an admin should check its logs.";
const READ_TROUBLE =
  "Couldn't read that file as audio; it may be damaged, or in a format the bot doesn't know.";
const SILENT_PART = "That part of the file is silent.";
const NO_SOUND = "That file has no sound in it, or isn't an audio file.";

/** The part of a file that becomes the sound, and how it is edited. */
export interface Trim {
  /** Where it starts in the file, in ms. */
  readonly startMs: number;
  /** Where it ends in the file, in ms; null for the end of the file. */
  readonly endMs: number | null;
  /** The longest the sound may be, from `startMs` on. 0 for no limit. */
  readonly maxSeconds: number;
  /** Linear volume multiplier (1 = unchanged). Defaults to 1. */
  readonly volume?: number;
  /** Fade-in length in ms. Defaults to 0. */
  readonly fadeInMs?: number;
  /** Fade-out length in ms. Defaults to 0. */
  readonly fadeOutMs?: number;
  /** Remove leading silence (default true). */
  readonly trimSilence?: boolean;
  /** Even out loudness with loudnorm (default true). */
  readonly normalize?: boolean;
}

export interface PreparedSound {
  /** WebM with one Opus track, mono at 48 kHz. */
  readonly audio: Uint8Array;
  readonly durationMs: number;
  /** PEAKS from src/web/rpc.ts loudnesses from 0 to 100, left to right. */
  readonly peaks: number[];
  /** The part asked for ran past `maxSeconds`, so the sound stops there. */
  readonly cut: boolean;
}

/** Whether ffmpeg broke because of its install, the member's file, or the clock. */
class FfmpegError extends Data.TaggedError("FfmpegError")<{
  readonly message: string;
  readonly kind: "setup" | "file" | "timeout";
}> {}

const makeAudio = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const slots = yield* Semaphore.make(MAX_RUNNING);
  /** Jobs going on or waiting for a slot. */
  let queued = 0;

  /** Waits for a free slot, or says the bot is busy when too many already wait. */
  function withSlot<A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | UserError, R> {
    return Effect.suspend((): Effect.Effect<A, E | UserError, R> => {
      if (queued >= MAX_RUNNING + MAX_WAITING) {
        return refuse("The bot is busy with other sounds; try again in a minute.");
      }
      queued++;
      return slots.withPermits(1)(effect).pipe(Effect.ensuring(Effect.sync(() => queued--)));
    });
  }

  /**
   * Runs `ffmpeg` or `ffprobe` directly via `Bun.spawn` and collects what it
   * writes and its exit code. When `onStdout` is given, stdout chunks are
   * streamed straight to it without buffering. A run that takes too long or is
   * interrupted is killed rather than left to hang.
   */
  function run(command: string, args: string[], onStdout?: (chunk: Uint8Array) => void) {
    return Effect.acquireUseRelease(
      Effect.try({
        try: () => Bun.spawn([command, ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe" }),
        catch: (err) =>
          new FfmpegError({
            message: `couldn't run ${command}: ${err instanceof Error ? err.message : String(err)}`,
            kind: "setup",
          }),
      }),
      (proc) =>
        Effect.tryPromise({
          try: async () => {
            const readStdout = onStdout
              ? (async () => {
                  const reader = proc.stdout.getReader();
                  try {
                    for (;;) {
                      const { done, value } = await reader.read();
                      if (done) break;
                      if (value) onStdout(value);
                    }
                  } finally {
                    reader.releaseLock();
                  }
                  return new Uint8Array(0);
                })()
              : new Response(proc.stdout).bytes();
            const [stdout, stderr, code] = await Promise.all([
              readStdout,
              new Response(proc.stderr).text(),
              proc.exited,
            ]);
            return { stdout, stderr, code };
          },
          catch: (err) =>
            new FfmpegError({
              message: err instanceof Error ? err.message : String(err),
              kind: "file",
            }),
        }),
      (proc) =>
        Effect.sync(() => {
          if (proc.exitCode === null) {
            try {
              proc.kill();
            } catch {
              // already exited
            }
          }
        }),
    ).pipe(
      Effect.timeoutOrElse({
        duration: TIMEOUT,
        orElse: () =>
          Effect.fail(new FfmpegError({ message: `${command} took too long and was stopped`, kind: "timeout" })),
      }),
    );
  }

  /** Turns a failure that isn't about the file into what the member reads. */
  function explain(err: FfmpegError): Effect.Effect<never, UserError> {
    switch (err.kind) {
      case "setup":
        return Effect.logError(`ffmpeg isn't set up: ${err.message}`).pipe(Effect.andThen(refuse(SETUP_TROUBLE)));
      case "timeout":
        return Effect.logWarning(`ffmpeg took too long: ${err.message}`).pipe(
          Effect.andThen(refuse("That file took too long to process.")),
        );
      case "file":
        return Effect.logWarning(`ffmpeg failed: ${err.message}`).pipe(Effect.andThen(refuse(READ_TROUBLE)));
    }
  }

  /** Logs what ffmpeg said about a file, then refuses it with the usual message. */
  function unreadable(stderr: string, code: number) {
    return Effect.logWarning(`ffmpeg couldn't read the file: ${stderr.trim() || `exited with ${code}`}`).pipe(
      Effect.andThen(refuse(READ_TROUBLE)),
    );
  }

  /**
   * Asks ffprobe how long the input is and whether it holds audio at all. A
   * file ffprobe can't read has no sound either, as far as a member can tell.
   */
  function probe(input: string) {
    return run("ffprobe", [
      "-v",
      "error",
      "-select_streams",
      "a:0",
      "-show_entries",
      "stream=codec_type:format=duration",
      "-of",
      "json",
      input,
    ]).pipe(
      Effect.flatMap(({ stdout, stderr, code }) => {
        const info = code === 0 ? probeInfo(stdout) : null;
        if (info?.audio) return Effect.succeed(info.durationMs);
        return Effect.logWarning(
          `ffprobe found no sound in the file: ${stderr.trim() || `exited with ${code}`}`,
        ).pipe(Effect.andThen(refuse(NO_SOUND)));
      }),
    );
  }

  /**
   * Makes a sound of `file`, any audio or video file ffmpeg reads. Fails
   * with a UserError the member reads when it isn't audio, the part is
   * silent or empty, or the bot is busy with other sounds.
   */
  const prepare = Effect.fn("Audio.prepare")(function* (
    file: Uint8Array,
    trim: Trim,
  ): Effect.fn.Return<PreparedSound, UserError> {
    return yield* withSlot(
      Effect.gen(function* () {
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "orianna-sound-" }).pipe(Effect.orDie);
        const input = path.join(dir, "input");
        // ffmpeg reads m4a and the like from a file, not from a pipe.
        yield* fs.writeFile(input, file).pipe(Effect.orDie);

        const maxMs = trim.maxSeconds > 0 ? trim.maxSeconds * 1000 : Number.POSITIVE_INFINITY;
        // Skip the separate ffprobe spawn on the common path: we only need
        // input duration before encoding when fading out an uncapped clip
        // longer than 120s, or afterwards when the output actually hits maxMs.
        const needsInitialProbe =
          (trim.fadeOutMs ?? 0) > 0 && trim.endMs === null && (trim.maxSeconds === 0 || trim.maxSeconds > 120);
        let inputDurationMs: number | null | undefined = needsInitialProbe ? yield* probe(input) : undefined;
        const requestedMsBefore = (trim.endMs ?? inputDurationMs ?? Number.POSITIVE_INFINITY) - trim.startMs;
        const estimatedMs = Math.min(requestedMsBefore, maxMs);

        // `-ss` and `-to` come before `-i` so ffmpeg seeks instead of decoding
        // all the way there; `-t` comes after as a hard cap when `maxSeconds > 0`.
        // One filter_complex pass writes the Opus WebM and streams 8 kHz s16le
        // PCM to stdout simultaneously so duration, silence and peaks need no
        // second decode pass or full-clip PCM buffer.
        const out = path.join(dir, "out.webm");
        const maxDuration = trim.maxSeconds > 0 ? ["-t", `${trim.maxSeconds}`] : [];
        const analyzer = new PcmAnalyzer();
        const encoded = yield* run(
          "ffmpeg",
          [
            "-hide_banner",
            "-nostdin",
            "-v",
            "error",
            "-threads",
            "1",
            "-filter_threads",
            "1",
            "-filter_complex_threads",
            "1",
            ...(trim.startMs > 0 ? ["-ss", `${trim.startMs / 1000}`] : []),
            ...(trim.endMs === null ? [] : ["-to", `${trim.endMs / 1000}`]),
            "-i",
            input,
            "-filter_complex",
            `[0:a:0]${buildFilter(trim, estimatedMs)},asplit=2[enc][ana]`,
            "-map",
            "[enc]",
            "-vn",
            "-sn",
            "-dn",
            ...maxDuration,
            "-ac",
            "1",
            "-ar",
            "48000",
            "-c:a",
            "libopus",
            "-b:a",
            "96k",
            "-f",
            "webm",
            out,
            "-map",
            "[ana]",
            "-vn",
            "-sn",
            "-dn",
            ...maxDuration,
            "-ac",
            "1",
            "-ar",
            "8000",
            "-f",
            "s16le",
            "pipe:1",
          ],
          (chunk) => analyzer.push(chunk),
        );
        if (encoded.code !== 0) {
          if (inputDurationMs === undefined) yield* probe(input);
          return yield* unreadable(encoded.stderr, encoded.code);
        }
        if (analyzer.samples === 0 || analyzer.loudest < SILENT) return yield* refuse(SILENT_PART);

        const audio = yield* fs.readFile(out).pipe(Effect.orDie);
        const durationMs = Math.round(analyzer.samples / SAMPLES_PER_MS);
        let cut = false;
        if (trim.maxSeconds > 0 && durationMs >= maxMs - 100) {
          if (trim.endMs === null && inputDurationMs === undefined) {
            inputDurationMs = yield* probe(input);
          }
          const requestedMs = (trim.endMs ?? inputDurationMs ?? Number.POSITIVE_INFINITY) - trim.startMs;
          cut = requestedMs > maxMs;
        }

        return { audio, durationMs, peaks: analyzer.peaks(), cut };
      }).pipe(
        Effect.scoped,
        Effect.catchTag("FfmpegError", explain),
      ),
    );
  });

  /**
   * Transcodes any audio or video file ffmpeg reads to a compact mono MP3 so
   * browsers that can't decode the original container can still preview and
   * edit it on the waveform.
   */
  const preview = Effect.fn("Audio.preview")(function* (file: Uint8Array): Effect.fn.Return<Uint8Array, UserError> {
    return yield* withSlot(
      Effect.gen(function* () {
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "orianna-preview-" }).pipe(Effect.orDie);
        const input = path.join(dir, "input");
        yield* fs.writeFile(input, file).pipe(Effect.orDie);

        const out = path.join(dir, "preview.mp3");
        const encoded = yield* run("ffmpeg", [
          "-hide_banner",
          "-nostdin",
          "-v",
          "error",
          "-threads",
          "1",
          "-i",
          input,
          "-map",
          "0:a:0",
          "-vn",
          "-sn",
          "-dn",
          "-ac",
          "1",
          "-ar",
          "24000",
          "-c:a",
          "libmp3lame",
          "-b:a",
          "64k",
          "-f",
          "mp3",
          out,
        ]);
        if (encoded.code !== 0) {
          yield* probe(input);
          return yield* unreadable(encoded.stderr, encoded.code);
        }
        return yield* fs.readFile(out).pipe(Effect.orDie);
      }).pipe(
        Effect.scoped,
        Effect.catchTag("FfmpegError", explain),
      ),
    );
  });

  /**
   * Checks that ffmpeg and ffprobe run and that ffmpeg can encode Opus.
   * Returns what's wrong, if anything.
   */
  const check = Effect.gen(function* () {
    const problems: string[] = [];
    const ffmpeg = yield* inspect("ffmpeg", ["-hide_banner", "-encoders"]);
    if (ffmpeg.problem) {
      problems.push(`ffmpeg doesn't work: ${ffmpeg.problem}`);
    } else if (!ffmpeg.output.includes("libopus")) {
      problems.push("ffmpeg can't encode Opus (libopus)");
    }
    const ffprobe = yield* inspect("ffprobe", ["-version"]);
    if (ffprobe.problem) problems.push(`ffprobe doesn't work: ${ffprobe.problem}`);
    return problems;
  });

  /** Runs a command for `check`, describing a failure rather than failing. */
  function inspect(command: string, args: string[]) {
    return run(command, args).pipe(
      Effect.map(({ stdout, stderr, code }) => ({
        output: `${new TextDecoder().decode(stdout)}\n${stderr}`,
        problem: code === 0 ? null : stderr.trim() || `exited with ${code}`,
      })),
      Effect.catchTag("FfmpegError", (err) => Effect.succeed({ output: "", problem: err.message })),
    );
  }

  return { check, prepare, preview };
});

/** Makes sounds with ffmpeg, one at a time. */
export class Audio extends Context.Service<
  Audio,
  {
    /** What's wrong with ffmpeg, like that it's missing or can't encode Opus; empty when it works. */
    readonly check: Effect.Effect<string[]>;
    /**
     * Makes a sound of `file`, any audio or video file ffmpeg reads. Fails
     * with a UserError the member reads when it isn't audio, the part is
     * silent or empty, or the bot is busy with other sounds.
     */
    readonly prepare: (file: Uint8Array, trim: Trim) => Effect.Effect<PreparedSound, UserError>;
    /** Transcodes `file` to a browser-playable mono MP3 for waveform preview. */
    readonly preview: (file: Uint8Array) => Effect.Effect<Uint8Array, UserError>;
  }
>()("orianna/Audio") {
  static readonly layer = Layer.effect(Audio, makeAudio);
}

/** Reads ffprobe's JSON: whether there's an audio stream, and the file's length. */
function probeInfo(json: Uint8Array): { audio: boolean; durationMs: number | null } {
  try {
    const report = JSON.parse(new TextDecoder().decode(json));
    const audio =
      Array.isArray(report.streams) &&
      report.streams.some((stream: { codec_type?: string }) => stream.codec_type === "audio");
    const seconds = Number(report.format?.duration);
    return { audio, durationMs: Number.isFinite(seconds) ? Math.round(seconds * 1000) : null };
  } catch {
    return { audio: false, durationMs: null };
  }
}

/**
 * Computes sample count, peak amplitude and waveform peaks from streamed 16-bit
 * little-endian PCM chunks without retaining the raw PCM buffer. Uses a fixed
 * hierarchical max-bin buffer so memory stays O(1) even for uncapped clips.
 */
class PcmAnalyzer {
  private readonly bins = new Uint16Array(PEAK_BINS);
  private binCount = 0;
  private binSize = 1;
  private binMax = 0;
  private binFill = 0;
  private hasCarry = false;
  private carry = 0;
  samples = 0;
  loudest = 0;

  private addSample(sample: number) {
    const abs = sample < 0 ? -sample : sample;
    this.samples++;
    if (abs > this.loudest) this.loudest = abs;
    if (abs > this.binMax) this.binMax = abs;
    if (++this.binFill === this.binSize) {
      if (this.binCount === PEAK_BINS) {
        const half = PEAK_BINS >> 1;
        for (let i = 0; i < half; i++) {
          const a = this.bins[i << 1]!;
          const b = this.bins[(i << 1) | 1]!;
          this.bins[i] = a >= b ? a : b;
        }
        this.binCount = half;
        this.binSize *= 2;
        return;
      }
      this.bins[this.binCount++] = this.binMax;
      this.binMax = 0;
      this.binFill = 0;
    }
  }

  push(chunk: Uint8Array) {
    const len = chunk.byteLength;
    if (len === 0) return;
    let offset = 0;
    if (this.hasCarry) {
      this.hasCarry = false;
      this.addSample(((this.carry | (chunk[0]! << 8)) << 16) >> 16);
      offset = 1;
    }
    const remaining = len - offset;
    const count = remaining >> 1;
    if (count > 0) {
      if (IS_LITTLE_ENDIAN && ((chunk.byteOffset + offset) & 1) === 0) {
        const view = new Int16Array(chunk.buffer, chunk.byteOffset + offset, count);
        for (let i = 0; i < count; i++) this.addSample(view[i]!);
      } else {
        for (let i = 0, p = offset; i < count; i++, p += 2) {
          this.addSample(((chunk[p]! | (chunk[p + 1]! << 8)) << 16) >> 16);
        }
      }
    }
    if ((remaining & 1) === 1) {
      this.carry = chunk[len - 1]!;
      this.hasCarry = true;
    }
  }

  /** The loudest sample in each of `PEAKS` slices, from 0 to 100 of the loudest one. */
  peaks(): number[] {
    if (this.samples === 0 || this.loudest === 0) return Array.from({ length: PEAKS }, () => 0);
    const totalBins = this.binCount + (this.binFill > 0 ? 1 : 0);
    const slices = new Array<number>(PEAKS);
    let maxSlice = 0;
    for (let i = 0; i < PEAKS; i++) {
      const start = Math.floor((i * totalBins) / PEAKS);
      const end = Math.min(totalBins, Math.floor(((i + 1) * totalBins) / PEAKS));
      let loudest = 0;
      for (let b = start; b < end; b++) {
        const val = b < this.binCount ? this.bins[b]! : this.binMax;
        if (val > loudest) loudest = val;
      }
      slices[i] = loudest;
      if (loudest > maxSlice) maxSlice = loudest;
    }
    return slices.map((slice) => Math.round((100 * slice) / maxSlice));
  }
}
