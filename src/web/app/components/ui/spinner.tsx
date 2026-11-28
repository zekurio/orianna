import { cn } from "cn";
import { SpinnerIcon } from "@/components/icons";

/** A spinning icon for the button whose action is running. */
function Spinner(props: { class?: string }) {
  return (
    <span
      data-slot="spinner"
      role="status"
      aria-label="Loading"
      class={cn("inline-flex size-4 items-center justify-center animate-spin", props.class)}
    >
      <SpinnerIcon size="100%" />
    </span>
  );
}

export { Spinner };
