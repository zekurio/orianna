import { Cause, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { AtomRpc } from "effect/reactivity";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { WebRpcs } from "../rpc.ts";

/** The calls in rpc.ts, as atoms, like `Api.query("session", undefined)`. */
export class Api extends AtomRpc.Service<Api>()("orianna/web/Api", {
  group: WebRpcs,
  protocol: RpcClient.layerProtocolHttp({ url: `${window.location.origin}/rpc` }).pipe(
    Layer.provide([FetchHttpClient.layer, RpcSerialization.layerNdjson]),
  ),
}) {}

/** Everything shown of karma, refreshed when it's set differently. */
export const KARMA_KEYS = ["karma"];

/** Everything shown of the soundboard, refreshed when a sound or its settings change. */
export const SOUND_KEYS = ["sounds"];

/** The soundboard page's call, which the add and settings dialogs read too. */
export const soundboardQuery = (guildId: string) =>
  Api.query("soundboard", { guildId }, { reactivityKeys: SOUND_KEYS });

/** The member's voice channel and what plays, which the soundboard page asks for every so often. */
export const soundboardVoiceQuery = (guildId: string) =>
  Api.query("soundboardVoice", { guildId }, { reactivityKeys: SOUND_KEYS });

/**
 * What the karma settings form offers. The karma page mounts it ahead with
 * `useAtomMount`, so the form is ready when it opens.
 */
export const karmaSetupQuery = (guildId: string) =>
  Api.query("karmaSetup", { guildId }, { reactivityKeys: KARMA_KEYS });

/**
 * What a failed call says to the member: the message of a refusal, or that
 * something went wrong.
 */
export function failureMessage(cause: Cause.Cause<unknown>): string {
  const failure = Cause.squash(cause) as { _tag?: string; message?: string };
  return failure._tag === "Refused" && failure.message ? failure.message : "That didn't work. Try again in a moment.";
}
