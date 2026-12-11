import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { OmarchyPalette } from "./omarchy.ts";
import type { LineEnding } from "./state.ts";

export type TextDocument = {
  text: string;
  lineEnding: LineEnding;
};

export function readText(path: string): Promise<TextDocument> {
  return invoke<TextDocument>("read_text", { path });
}

export function writeText(path: string, text: string, lineEnding: LineEnding): Promise<void> {
  return invoke("write_text", { path, text, lineEnding });
}

/** Native Open dialog; multiple selection. `null` if cancelled or nothing usable. */
export function pickOpenPaths(): Promise<string[] | null> {
  return invoke<string[] | null>("pick_open_paths");
}

export function pickSavePath(suggestedName: string): Promise<string | null> {
  return invoke<string | null>("pick_save_path", { suggestedName });
}

/** Bytes of an image file a Markdown preview references. */
export function readImage(path: string): Promise<ArrayBuffer> {
  return invoke<ArrayBuffer>("read_image", { path });
}

/** Open an http(s) or mailto link in the default browser or mail client. */
export function openExternal(url: string): Promise<void> {
  return invoke("open_external", { url });
}

/** Show the system print dialog for the window. Returns once it is requested, not when it closes. */
export function printWindow(): Promise<void> {
  return invoke("print_window");
}

export function loadRecent(): Promise<string[]> {
  return invoke<string[]>("load_recent");
}

export function rememberRecent(path: string): Promise<string[]> {
  return invoke<string[]>("remember_recent", { path });
}

export function forgetRecent(path: string): Promise<string[]> {
  return invoke<string[]>("forget_recent", { path });
}

export function defaultLineEnding(): Promise<LineEnding> {
  return invoke<LineEnding>("default_line_ending");
}

export function startupFiles(): Promise<string[]> {
  return invoke<string[]>("startup_files");
}

export function errorText(error: unknown): string {
  if (typeof error === "string" && error.trim()) return error;
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong.";
}

/** Omarchy's current theme palette, or `null` off Omarchy. */
export function omarchyPalette(): Promise<OmarchyPalette | null> {
  return invoke<OmarchyPalette | null>("omarchy_palette");
}

/** Called on every Omarchy theme switch; resolves to an unsubscribe function. */
export function onOmarchyPalette(handler: (palette: OmarchyPalette | null) => void): Promise<() => void> {
  return listen<OmarchyPalette | null>("omarchy-theme", (event) => handler(event.payload));
}
