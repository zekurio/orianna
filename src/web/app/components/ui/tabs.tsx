import type { ComponentProps, JSX } from "@solidjs/web";
import {
  Tabs as TabsPrimitive,
  TabsList as TabsListPrimitive,
  TabsPanel,
  TabsTab as TabsTabPrimitive,
} from "@ui-sdk/solid/tabs";
import { omit } from "solid-js";
import { cn } from "cn";

type TabsProps = {
  /** The selected tab's value. Pass it to control the tabs. */
  value?: string | null;
  /** The tab selected at first, when uncontrolled. */
  defaultValue?: string | null;
  onValueChange?: (value: string) => void;
  orientation?: "horizontal" | "vertical";
  /** `automatic` selects a tab as the arrow keys reach it; `manual` waits for Enter. */
  activation?: "automatic" | "manual";
  loop?: boolean;
  /** Keeps hidden panels findable with the browser's find command. */
  hiddenUntilFound?: boolean;
  class?: string;
  children?: JSX.Element;
};

/** Layered sections of content, one shown at a time. */
function Tabs(props: TabsProps) {
  const rest = omit(props, "class", "children", "orientation", "onValueChange");
  return (
    <TabsPrimitive
      orientation={props.orientation ?? "horizontal"}
      onValueChange={(value) => {
        // Callers only hear of a tab being chosen.
        if (value !== null) props.onValueChange?.(value);
      }}
      class={cn("group/tabs flex gap-2 data-horizontal:flex-col", props.class)}
      {...rest}
    >
      {props.children}
    </TabsPrimitive>
  );
}

function TabsList(props: ComponentProps<typeof TabsListPrimitive> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <TabsListPrimitive
      class={cn(
        "inline-flex w-fit items-center justify-center rounded-lg bg-muted p-[3px] text-muted-foreground group-data-horizontal/tabs:h-8 group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col",
        props.class,
      )}
      {...rest}
    />
  );
}

function TabsTrigger(props: ComponentProps<typeof TabsTabPrimitive> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <TabsTabPrimitive
      class={cn(
        "relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-1.5 py-0.5 text-sm font-medium whitespace-nowrap text-muted-foreground transition-all group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 data-[selected]:border-input data-[selected]:text-foreground data-[selected]:shadow-sm dark:data-[selected]:bg-input/30 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        props.class,
      )}
      {...rest}
    />
  );
}

/** The content of one tab. It renders only while its tab is selected. */
function TabsContent(props: ComponentProps<typeof TabsPanel> & { class?: string }) {
  const rest = omit(props, "class");
  return <TabsPanel class={cn("flex-1 text-sm outline-none", props.class)} {...rest} />;
}

export { Tabs, TabsList, TabsTrigger, TabsContent };
