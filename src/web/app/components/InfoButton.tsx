import type { JSX } from "@solidjs/web";
import { createSignal } from "solid-js";
import { cn } from "cn";

import { InfoIcon } from "@/components/icons";
import { buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

// An explanation kept out of the way: a small button whose tooltip says what
// it explains, and which opens the explanation in a dialog. For help a page
// doesn't need on screen all the time.

export function InfoButton(props: { label: string; title: string; children: JSX.Element }) {
  const [open, setOpen] = createSignal(false);
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          class={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }), "text-muted-foreground")}
          aria-label={props.label}
          onClick={() => setOpen(true)}
        >
          <InfoIcon />
        </TooltipTrigger>
        <TooltipContent>{props.label}</TooltipContent>
      </Tooltip>
      <Dialog open={open()} onOpenChange={setOpen}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>{props.title}</DialogTitle>
          </DialogHeader>
          {props.children}
        </DialogContent>
      </Dialog>
    </>
  );
}
