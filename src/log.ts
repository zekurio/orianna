import { createLogger, type Logger as FluxerLogger } from "@fluxerjs/core";
import { Cause, Duration, Effect, Layer, Logger, type LogLevel, References } from "effect";
import { AppConfig, type LogLevelName } from "./config.ts";

// Everything the bot logs goes to stdout: its own logs, the web server's
// requests and the calls the app makes, and fluxer.js's logger. On a terminal
// each line starts with its level on a coloured badge and has the tag and the
// time on the right. Anywhere else, like under systemd, they're plain lines
// the journal puts a time on.

type Level = "fatal" | "error" | "warn" | "info" | "debug" | "trace";

/** The ANSI background and foreground codes for each level's TTY badge. */
const BADGE_ANSI: Record<Level, string> = {
  fatal: "41;30",
  error: "41;30",
  warn: "43;30",
  info: "46;30",
  debug: "100;37",
  trace: "100;37",
};

const makeBadge = (level: Level): string => {
  // Padded to the longest level, so the messages line up.
  const text = ` ${level.toUpperCase().padEnd(5)} `;
  return Bun.enableANSIColors ? `\x1b[${BADGE_ANSI[level]}m${text}\x1b[39;49m` : text;
};

const BADGES: Record<Level, string> = {
  fatal: makeBadge("fatal"),
  error: makeBadge("error"),
  warn: makeBadge("warn"),
  info: makeBadge("info"),
  debug: makeBadge("debug"),
  trace: makeBadge("trace"),
};

const gray = (text: string): string => (Bun.enableANSIColors && text ? `\x1b[90m${text}\x1b[39m` : text);

const formatArg = (arg: unknown, colors: boolean): string =>
  typeof arg === "string"
    ? arg
    : arg instanceof Error
      ? (arg.stack ?? arg.message)
      : Bun.inspect(arg, { colors });

const isTTY = Boolean(process.stdout.isTTY);

function writeLog(level: Level, tag: string | undefined, args: readonly unknown[]): void {
  const colors = isTTY && Bun.enableANSIColors;
  const text = args.map((arg) => formatArg(arg, colors)).join(" ");
  if (isTTY) {
    const [first = "", ...more] = text.split("\n");
    const left = `${BADGES[level]} ${first}`;
    const time = new Date().toLocaleTimeString();
    const right = gray(tag ? `${tag} ${time}` : time);
    const space = (process.stdout.columns ?? 0) - Bun.stringWidth(left) - Bun.stringWidth(right);
    const line = `${left}${" ".repeat(Math.max(space, 1))}${right}`;
    process.stdout.write(`${more.length > 0 ? `${line}\n${more.join("\n")}` : line}\n`);
    return;
  }
  const prefix = tag ? `[${level}] [${tag}]` : `[${level}]`;
  process.stdout.write(`${text ? `${prefix} ${text}` : prefix}\n`);
}

const TAG = "tag";

/** Tags the logs of an effect with what they're about, like `http` or `fluxer`. */
export const tagLogs = (tag: string) => Effect.annotateLogs(TAG, tag);

const METHODS: Record<LogLevel.LogLevel, Level> = {
  All: "trace",
  Fatal: "fatal",
  Error: "error",
  Warn: "warn",
  Info: "info",
  Debug: "debug",
  Trace: "trace",
  None: "trace",
};

/** Other annotations go after the message as `key=value`. */
const fields = (annotations: Readonly<Record<string, unknown>>): string[] =>
  Object.entries(annotations).map(([key, value]) => `${key}=${typeof value === "string" ? value : JSON.stringify(value)}`);

const pretty = Logger.make(({ message, logLevel, cause, fiber }) => {
  const { [TAG]: tag, ...annotations } = fiber.getRef(References.CurrentLogAnnotations);
  const args = [
    ...(Array.isArray(message) ? message : [message]),
    ...fields(annotations),
    ...Cause.prettyErrors(cause),
  ];
  writeLog(METHODS[logLevel], typeof tag === "string" ? tag : undefined, args);
});

/** Logs in the bot's format instead of Effect's default logger. */
export const PrettyLogger = Logger.layer([pretty]);

const SEVERITIES: Record<LogLevelName, LogLevel.Severity> = {
  error: "Error",
  warn: "Warn",
  info: "Info",
  debug: "Debug",
};

/** Leaves out the logs below the config's `logLevel`. */
export const MinimumLogLevel = Layer.effect(
  References.MinimumLogLevel,
  Effect.map(AppConfig.current, ({ logLevel }) => SEVERITIES[logLevel]),
);

/** fluxer.js's logger, with its lines tagged `fluxer`. */
export function fluxerLogger(level: LogLevelName): FluxerLogger {
  return createLogger({
    level,
    sink: (level, message, extra) => writeLog(level, "fluxer", [message, ...fields(extra ?? {})]),
  });
}

/** `duration` in whole milliseconds, like `12ms`. */
export function millis(duration: Duration.Duration): string {
  return `${Math.round(Duration.toMillis(duration))}ms`;
}
