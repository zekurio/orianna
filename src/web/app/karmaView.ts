import { type Accessor, createSignal } from "solid-js";

// Whether the karma settings are open, for the button in the header and the
// one on a page where karma is off.

interface KarmaView {
  settingsOpen: Accessor<boolean>;
  setSettingsOpen: (open: boolean) => void;
  /** Starts over when the page is for another guild than last time. */
  enter: (guildId: string) => void;
}

// The app only renders in the browser, so the dialog's state lives at module
// scope where the header and the pages share it.
const [settingsOpen, setSettingsOpen] = createSignal(false);
/** The guild it's for; another one starts over. Nothing renders from it. */
let guildId: string | null = null;

const view: KarmaView = {
  settingsOpen,
  setSettingsOpen,
  enter: (id) => {
    if (guildId === id) return;
    guildId = id;
    setSettingsOpen(false);
  },
};

/** The karma settings' state; read the values through their accessors, like `settingsOpen()`. */
export function useKarmaView(): KarmaView {
  return view;
}
