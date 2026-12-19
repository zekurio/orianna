import { render } from "@solidjs/web";
import { lazy, Loading, Show } from "solid-js";
import { toasterMounted } from "@/components/ui/toaster-mount";
import { App } from "./App.tsx";

const Toaster = lazy(() => import("@/components/ui/toast").then(({ Toaster }) => ({ default: Toaster })));

render(
  () => (
    <>
      <App />
      <Show when={toasterMounted()}>
        <Loading>
          <Toaster />
        </Loading>
      </Show>
    </>
  ),
  document.getElementById("root") as HTMLElement,
);
