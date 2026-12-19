import { Cause, Effect, Exit } from "effect";
import { Atom, type AsyncResult, AtomRegistry } from "effect/reactivity";
import { type Accessor, createMemo, createSignal, onCleanup } from "solid-js";

// Effect's atoms in Solid. @effect/atom-solid is for Solid 1, so these read
// and write the app's one registry the way @effect/atom-react's hooks did.
// Each takes an atom, or a function returning one when it depends on props
// or signals, like `useAtomValue(() => Api.query("commands", { guildId: props.guildId }))`.

/**
 * Every atom the app reads lives here. Idle caching is set per query in
 * `api.ts` rather than via `defaultIdleTTL`: `Atom.withReactivity` wraps a
 * query with `idleTTL: 0`, so a registry default would drop the reactivity
 * listener while keeping the inner query cached (and would also keep
 * `timeToLive: 0` live queries cached).
 */
export const registry = AtomRegistry.make();

type AtomOf<A> = Atom.Atom<A> | Accessor<Atom.Atom<A>>;

function accessor<A>(atom: AtomOf<A>): Accessor<Atom.Atom<A>> {
  return Atom.isAtom(atom) ? () => atom : atom;
}

/** Keeps the atom mounted while the calling component is, following it when it changes. */
function mount<A>(atom: Accessor<Atom.Atom<A>>): void {
  createMemo(() => {
    const release = registry.mount(atom());
    onCleanup(release);
  });
}

/** The atom's value, current as it changes. */
export function useAtomValue<A>(atom: AtomOf<A>): Accessor<A> {
  const current = accessor(atom);
  // The registry can tell of a change while another component reads an atom
  // for the first time, which counts as a write inside a computation.
  const [version, setVersion] = createSignal(0, { ownedWrite: true });
  createMemo(() => {
    const unsubscribe = registry.subscribe(current(), () => setVersion((n) => n + 1));
    onCleanup(unsubscribe);
  });
  return createMemo(() => {
    version();
    return registry.get(current());
  });
}

/** Keeps the atom mounted, like a query read ahead so it's ready when a form opens. */
export function useAtomMount<A>(atom: AtomOf<A>): void {
  mount(accessor(atom));
}

/** Mounts the atom and returns a function that loads it again. */
export function useAtomRefresh<A>(atom: AtomOf<A>): () => void {
  const current = accessor(atom);
  mount(current);
  return () => registry.refresh(current());
}

/**
 * Mounts a writable atom, like a mutation, and returns a setter. With
 * `mode: "promiseExit"`, the setter resolves with how the call went.
 */
export function useAtomSet<R extends AsyncResult.AsyncResult<any, any>, W>(
  atom: Atom.Writable<R, W>,
  options: { mode: "promiseExit" },
): (value: W) => Promise<Exit.Exit<AsyncResult.AsyncResult.Success<R>, AsyncResult.AsyncResult.Failure<R>>>;
export function useAtomSet<R extends AsyncResult.AsyncResult<any, any>, W>(
  atom: Atom.Writable<R, W>,
  options: { mode: "promise" },
): (value: W) => Promise<AsyncResult.AsyncResult.Success<R>>;
export function useAtomSet<R, W>(atom: Atom.Writable<R, W>): (value: W) => void;
export function useAtomSet<R, W>(
  atom: Atom.Writable<R, W>,
  options?: { mode: "promise" | "promiseExit" },
): (value: W) => unknown {
  mount(() => atom);
  if (!options) return (value) => registry.set(atom, value);
  return (value) => {
    registry.set(atom, value);
    const exit = Effect.runPromiseExit(
      AtomRegistry.getResult(registry, atom as unknown as Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>, {
        suspendOnWaiting: true,
      }),
    );
    if (options.mode === "promiseExit") return exit;
    return exit.then((exit) => {
      if (Exit.isSuccess(exit)) return exit.value;
      throw Cause.squash(exit.cause);
    });
  };
}
