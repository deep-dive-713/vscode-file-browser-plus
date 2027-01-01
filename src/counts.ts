import { l10n } from "vscode";

const formatted = (count: number) => count.toLocaleString("en-US");

export const countItems = (count: number): string =>
  count === 1 ? l10n.t("1 item") : l10n.t("{0} items", formatted(count));

export const countFiles = (count: number): string =>
  count === 1 ? l10n.t("1 file") : l10n.t("{0} files", formatted(count));

/** When there are more files than were counted. */
export const countFilesSoFar = (count: number): string =>
  l10n.t("{0}+ files", formatted(count));

export const countFolders = (count: number): string =>
  count === 1 ? l10n.t("1 folder") : l10n.t("{0} folders", formatted(count));

export const countUnreadable = (count: number): string =>
  l10n.t("{0} unreadable", formatted(count));
