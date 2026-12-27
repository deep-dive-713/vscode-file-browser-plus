import { l10n } from "vscode";

/**
 * What the user chooses a folder for, or the file to compare with. `what` is a name in quotes, or
 * tells how many items. Each sentence is written out, as other languages have another word order.
 */
export interface Choosing {
  kind: "save" | "compare" | "copy" | "move";
  what: string;
}

/** The title of the list, while the folder at `path` is listed. */
export function choosingTitle({ kind, what }: Choosing, path: string): string {
  switch (kind) {
    case "save":
      return l10n.t("Save {0} to: {1}", what, path);
    case "compare":
      return l10n.t("Compare {0} with: {1}", what, path);
    case "copy":
      return l10n.t("Copy {0} to: {1}", what, path);
    case "move":
      return l10n.t("Move {0} to: {1}", what, path);
  }
}

/** The item that chooses the listed folder. */
export function hereLabel({ kind, what }: Choosing): string {
  switch (kind) {
    case "save":
      return l10n.t("Save {0} here", what);
    case "compare":
      return l10n.t("Compare {0} here", what);
    case "copy":
      return l10n.t("Copy {0} here", what);
    case "move":
      return l10n.t("Move {0} here", what);
  }
}

/** What to do next, in the line that tells the keys. */
export function choosingHint({ kind }: Choosing): string {
  switch (kind) {
    case "save":
      return l10n.t(
        "Go to a folder with ←/→ or Ctrl + B, then type a file name and press Enter",
      );
    case "compare":
      return l10n.t(
        "Go to the other file with ←/→ or Ctrl + B, and press Enter on it",
      );
    case "copy":
      return l10n.t(
        'Go to a folder with ←/→ or Ctrl + B, then choose "Copy … here"',
      );
    case "move":
      return l10n.t(
        'Go to a folder with ←/→ or Ctrl + B, then choose "Move … here"',
      );
  }
}

/** Told when the user chooses something else than a folder. */
export function choosingHelp({ kind }: Choosing): string {
  switch (kind) {
    case "save":
      return l10n.t(
        "That file exists already. Type another name, or go to another folder.",
      );
    case "compare":
      return l10n.t('Go to a folder and choose "Compare … here"');
    case "copy":
      return l10n.t('Go to a folder and choose "Copy … here"');
    case "move":
      return l10n.t('Go to a folder and choose "Move … here"');
  }
}
