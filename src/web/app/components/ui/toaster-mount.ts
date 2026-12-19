import { createSignal } from "solid-js";

/** Flips on once any page or form that shows toasts loads, mounting `<Toaster />` lazily. */
export const [toasterMounted, setToasterMounted] = createSignal(false);
