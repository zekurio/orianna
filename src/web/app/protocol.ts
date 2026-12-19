import { Effect, Layer } from "effect";
import { HttpClientError } from "effect/http";
import { RpcClient, RpcClientError, RpcMessage, RpcSerialization } from "effect/rpc";

// RpcClient.layerProtocolHttp over the browser's fetch, without HttpClient,
// whose requests and streams would otherwise be a good part of the app's
// first script. It speaks the same: each call is one POST of its ndjson
// request, answered with ndjson that is read as it streams in, and it fails
// with the same RpcClientErrors.

const httpError = (kind: "TransportError" | "DecodeError" | "EmptyBodyError", cause: unknown) =>
  new RpcClientError.RpcClientError({
    reason: new HttpClientError.HttpClientErrorSchema({ _tag: "HttpError", kind, cause }),
  });

const defect = (message: string, cause: unknown) =>
  new RpcClientError.RpcClientError({ reason: new RpcClientError.RpcClientDefect({ message, cause }) });

/** Sends each call to `url` with fetch, like `RpcClient.layerProtocolHttp` without batching. */
export const layerProtocolFetch = (
  url: string,
): Layer.Layer<RpcClient.Protocol, never, RpcSerialization.RpcSerialization> =>
  Layer.effect(RpcClient.Protocol)(
    RpcClient.Protocol.make(
      Effect.fnUntraced(function* (write) {
        const serialization = yield* RpcSerialization.RpcSerialization;

        const exchange = (clientId: number, request: RpcMessage.RequestEncoded, signal: AbortSignal) =>
          Effect.gen(function* () {
            const parser = serialization.makeUnsafe();
            const body = yield* Effect.tryPromise({
              try: () =>
                fetch(url, {
                  method: "POST",
                  headers: { "content-type": serialization.contentType },
                  body: parser.encode(request) as string,
                  signal,
                }).then((res) => res.body),
              catch: (cause) => httpError("TransportError", cause),
            });
            if (body === null) return yield* httpError("EmptyBodyError", "can not create stream from empty body");

            const id = String(request.id);
            const reader = body.getReader();
            let answered = false;
            let ended = false;
            for (;;) {
              const chunk = yield* Effect.tryPromise({
                try: () => reader.read(),
                catch: (cause) => httpError("DecodeError", cause),
              });
              if (chunk.done) break;
              const responses = yield* Effect.try({
                try: () => parser.decode(chunk.value) as ReadonlyArray<RpcMessage.FromServerEncoded>,
                catch: (cause) => defect("Error decoding HTTP response", cause),
              });
              for (const response of responses) {
                answered = true;
                // Its exit ends the call, and defects and protocol errors end
                // every call of the client.
                if (response._tag === "Exit") ended ||= String(response.requestId) === id;
                else ended ||= RpcMessage.isTerminalResponse(response);
                yield* write(clientId, response);
              }
            }
            if (!answered) return yield* defect("Received empty HTTP response from RPC server", request);
            if (!ended) return yield* defect("HTTP response ended before RPC request completed", request);
          });

        return {
          send: (clientId, request) => {
            if (request._tag !== "Request") return Effect.void;
            // Aborted when the call ends, which stops the request of one that
            // was interrupted or failed partway.
            const controller = new AbortController();
            return exchange(clientId, request, controller.signal).pipe(
              Effect.ensuring(Effect.sync(() => controller.abort())),
            );
          },
          supportsAck: false,
          supportsTransferables: false,
          codecFor: serialization.codecFor,
        };
      }),
    ),
  );
