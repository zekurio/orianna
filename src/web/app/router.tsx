import type { JSX } from "@solidjs/web";
import { type Accessor, createSignal, omit } from "solid-js";

// The app routes in the browser with the history API; the server answers
// every page with the app.

const [path, setPath] = createSignal(window.location.pathname);
window.addEventListener("popstate", () => setPath(window.location.pathname));

/** The path of the page, which changes as the member moves around. */
export function usePath(): Accessor<string> {
  return path;
}

export function navigate(to: string, { replace = false } = {}) {
  if (replace) window.history.replaceState(null, "", to);
  else window.history.pushState(null, "", to);
  setPath(window.location.pathname);
}

type LinkProps = { to: string; onClick?: (event: MouseEvent) => void } & Omit<
  JSX.AnchorHTMLAttributes<HTMLAnchorElement>,
  "href" | "onClick"
>;

/** A link that moves within the app without loading the page again. */
export function Link(props: LinkProps) {
  const rest = omit(props, "to", "onClick");
  const follow = (event: MouseEvent) => {
    props.onClick?.(event);
    // Leave new tabs and windows to the browser.
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    navigate(props.to);
  };
  return <a {...rest} href={props.to} onClick={follow} />;
}
