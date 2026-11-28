import type { JSX } from "@solidjs/web";
import { AsyncResult } from "effect/reactivity";
import { type Accessor, createMemo, Match, Switch } from "solid-js";

// A call's result on screen. What it shows once the value is in stays while
// the call runs again and when the value changes, so a form there keeps what
// the member typed; it gets the value through an accessor.

export function Loaded<A, E>(props: {
  result: AsyncResult.AsyncResult<A, E>;
  /** Before the first answer, usually skeletons in a Placeholder. */
  initial: JSX.Element;
  /** The call's own failure, or undefined when something else went wrong. */
  failed: (error: E | undefined) => JSX.Element;
  children: (value: Accessor<A>) => JSX.Element;
}) {
  // While the call runs again, the result carries the same value, so nothing
  // below hears of it.
  const value = createMemo(() => (AsyncResult.isSuccess(props.result) ? props.result.value : undefined));
  return (
    <Switch fallback={props.initial}>
      {/* A function child is created once, while the Match holds. */}
      <Match when={AsyncResult.isSuccess(props.result)}>{(_success) => props.children(value as Accessor<A>)}</Match>
      <Match when={AsyncResult.isFailure(props.result)}>
        {AsyncResult.matchWithError(props.result, {
          onInitial: () => null,
          onSuccess: () => null,
          onError: (error) => props.failed(error),
          onDefect: () => props.failed(undefined),
        })}
      </Match>
    </Switch>
  );
}
