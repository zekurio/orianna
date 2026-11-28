import type { ComponentProps, JSX } from "@solidjs/web";
import { cva, type VariantProps } from "class-variance-authority";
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

const tabsListVariants = cva(
  "group/tabs-list inline-flex w-fit items-center justify-center rounded-lg p-[3px] text-muted-foreground group-data-horizontal/tabs:h-8 group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col data-[variant=line]:rounded-none",
  {
    variants: {
      variant: {
        default: "bg-muted",
        line: "gap-1 bg-transparent",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

function TabsList(
  props: ComponentProps<typeof TabsListPrimitive> &
    VariantProps<typeof tabsListVariants> & { class?: string },
) {
  const rest = omit(props, "class", "variant");
  return (
    <TabsListPrimitive
      data-variant={props.variant ?? "default"}
      class={cn(tabsListVariants({ variant: props.variant }), props.class)}
      {...rest}
    />
  );
}

function TabsTrigger(props: ComponentProps<typeof TabsTabPrimitive> & { class?: string }) {
  const rest = omit(props, "class");
  return (
    <TabsTabPrimitive
      class={cn(
        "relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-1.5 py-0.5 text-sm font-medium whitespace-nowrap text-foreground/60 transition-all group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 dark:text-muted-foreground dark:hover:text-foreground group-data-[variant=default]/tabs-list:data-[selected]:shadow-sm group-data-[variant=line]/tabs-list:data-[selected]:shadow-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        "group-data-[variant=line]/tabs-list:bg-transparent group-data-[variant=line]/tabs-list:data-[selected]:bg-transparent dark:group-data-[variant=line]/tabs-list:data-[selected]:border-transparent dark:group-data-[variant=line]/tabs-list:data-[selected]:bg-transparent",
        "data-[selected]:bg-background data-[selected]:text-foreground dark:data-[selected]:border-input dark:data-[selected]:bg-input/30 dark:data-[selected]:text-foreground",
        "after:absolute after:bg-foreground after:opacity-0 after:transition-opacity group-data-horizontal/tabs:after:inset-x-0 group-data-horizontal/tabs:after:bottom-[-5px] group-data-horizontal/tabs:after:h-0.5 group-data-vertical/tabs:after:inset-y-0 group-data-vertical/tabs:after:-right-1 group-data-vertical/tabs:after:w-0.5 group-data-[variant=line]/tabs-list:data-[selected]:after:opacity-100",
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

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants };
