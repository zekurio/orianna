import { Show } from "solid-js";
import { SignInIcon } from "@/components/icons";
import { standalone } from "@/components/page";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import portrait from "./orianna.png";

export function SignIn(props: { message?: string }) {
  return (
    <main class={standalone}>
      <img class="mb-2" src={portrait} alt="" width={160} height={160} />
      <h1 class="text-5xl text-foreground">Orianna</h1>
      <Show when={props.message}>
        {(message) => (
          <Alert class="max-w-sm">
            <AlertDescription>{message()}</AlertDescription>
          </Alert>
        )}
      </Show>
      <a class={buttonVariants({ size: "lg" })} href="/auth/login">
        <SignInIcon />
        Sign in with Fluxer
      </a>
    </main>
  );
}
