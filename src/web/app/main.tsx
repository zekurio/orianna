import { render } from "@solidjs/web";
import { Toaster } from "@/components/ui/toast";
import { App } from "./App.tsx";

render(
  () => (
    <>
      <App />
      <Toaster />
    </>
  ),
  document.getElementById("root") as HTMLElement,
);
