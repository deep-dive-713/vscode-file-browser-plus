import { l10n, QuickInputButton, ThemeIcon } from "vscode";
import type { FileBrowser } from "./browser";
import { dotfilesHidden, OPEN_TO_SIDE_KEY } from "./fileitem";
import { Key } from "./hint";
import { previewWanted } from "./preview";

const isMac = process.platform === "darwin";
const BACK_KEY = isMac ? "Ctrl + -" : "Alt + ←";
const FORWARD_KEY = isMac ? "Ctrl + Shift + -" : "Alt + →";

export interface ListButton extends QuickInputButton {
  run: (list: FileBrowser) => unknown;
}

/** The buttons above the list. */
export const listButtons: ListButton[] = [
  {
    iconPath: new ThemeIcon("keyboard"),
    tooltip: l10n.t("Show keys (Ctrl + H)"),
    run: (list) => list.showKeyList(),
  },
  {
    iconPath: new ThemeIcon("ellipsis"),
    tooltip: l10n.t("Actions on the selected item (Ctrl + A)"),
    run: (list) => list.actions(),
  },
  {
    iconPath: new ThemeIcon("new-folder"),
    tooltip: l10n.t("New folder in this folder"),
    run: (list) => list.newFolder(),
  },
  {
    iconPath: new ThemeIcon("list-tree"),
    tooltip: l10n.t("Search subfolders too: on/off (Ctrl + F)"),
    run: (list) => list.toggleSearch(),
  },
  {
    iconPath: new ThemeIcon("search"),
    tooltip: l10n.t("Search text in files: on/off (Ctrl + G)"),
    run: (list) => list.toggleContents(),
  },
  {
    iconPath: new ThemeIcon("sort-precedence"),
    tooltip: l10n.t("Sort by name, newest or largest (Ctrl + S)"),
    run: (list) => list.changeSort(),
  },
  {
    iconPath: new ThemeIcon("eye"),
    tooltip: l10n.t("Preview the selected file: on/off (Ctrl + P)"),
    run: (list) => list.togglePreview(),
  },
  {
    iconPath: new ThemeIcon("bookmark"),
    tooltip: l10n.t("Bookmarks and recent files (Ctrl + B)"),
    run: (list) => list.showPlaces(),
  },
  // The straight arrows are for ← and →, which go up and into folders.
  {
    iconPath: new ThemeIcon("discard"),
    tooltip: l10n.t("Back to the folder before ({0})", BACK_KEY),
    run: (list) => list.goBack(),
  },
  {
    iconPath: new ThemeIcon("redo"),
    tooltip: l10n.t("Forward again ({0})", FORWARD_KEY),
    run: (list) => list.goForward(),
  },
  {
    iconPath: new ThemeIcon("arrow-left"),
    tooltip: l10n.t("Go up to the parent folder (←)"),
    run: (list) => list.stepOut(),
  },
  {
    iconPath: new ThemeIcon("arrow-right"),
    tooltip: l10n.t("Go into the folder (→)"),
    run: (list) => list.stepIn(),
  },
];

/** The keys that can be used now. */
export function listKeys(list: FileBrowser): Key[] {
  const up = {
    key: "←",
    does: l10n.t("Up to the parent folder"),
    keyword: "parent folder",
    run: () => list.stepOut(),
  };
  const into = {
    key: "→",
    does: l10n.t("Into the folder"),
    keyword: "into folder",
    run: () => list.stepIn(),
  };
  const back = {
    key: BACK_KEY,
    does: l10n.t("Back to the folder before"),
    keyword: "back",
    run: () => list.goBack(),
  };
  const forward = {
    key: FORWARD_KEY,
    does: l10n.t("Forward again"),
    keyword: "forward",
    run: () => list.goForward(),
  };
  const bookmarks = {
    key: "Ctrl + B",
    does: l10n.t("Bookmarks and recent files"),
    keyword: "bookmarks",
    run: () => list.showPlaces(),
  };
  const sort = {
    key: "Ctrl + S",
    does: l10n.t("Sort by name, newest or largest"),
    keyword: "sort",
    run: () => list.changeSort(),
  };
  if (list.choosing) {
    return [sort, bookmarks, up, into, back, forward];
  }
  return [
    {
      key: "Ctrl + F",
      does:
        list.search === "names"
          ? l10n.t("Search this folder only")
          : l10n.t("Search subfolders"),
      keyword: "search",
      run: () => list.toggleSearch(),
    },
    {
      key: "Ctrl + G",
      does:
        list.search === "contents"
          ? l10n.t("Stop searching in files")
          : l10n.t("Search text in files"),
      keyword: "search text",
      run: () => list.toggleContents(),
    },
    {
      key: "Ctrl + A",
      does: l10n.t("Actions (copy, rename, delete…)"),
      keyword: "actions",
      run: () => list.actions(),
    },
    ...(list.searching
      ? []
      : [
          {
            key: "Ctrl + M",
            does: l10n.t("Mark or unmark, to act on several items"),
            keyword: "mark",
            run: () => list.toggleMark(),
          },
        ]),
    ...(list.searching ? [] : [sort]),
    {
      key: OPEN_TO_SIDE_KEY,
      does: l10n.t("Open the file to the side"),
      keyword: "open to side",
      run: () => list.openActiveToSide(),
    },
    {
      key: "Ctrl + P",
      does: previewWanted()
        ? l10n.t("Stop previewing files")
        : l10n.t("Preview the selected file"),
      keyword: "preview",
      run: () => list.togglePreview(),
    },
    {
      key: "Ctrl + I",
      does: dotfilesHidden()
        ? l10n.t("Show dotfiles")
        : l10n.t("Hide dotfiles (names starting with .)"),
      keyword: "dotfiles",
      run: () => list.toggleDotfiles(),
    },
    {
      key: "Ctrl + D",
      does: l10n.t("Change the date format"),
      keyword: "date format",
      run: () => list.changeDateFormat(),
    },
    {
      key: "Ctrl + U",
      does: l10n.t(
        "Calculate the size of the selected folder (on . all folders here)",
      ),
      keyword: "size",
      run: () => list.calculateSelectedSize(),
    },
    bookmarks,
    up,
    into,
    back,
    forward,
    {
      key: "Tab",
      does: l10n.t("Complete the name"),
      keyword: "complete",
      run: () => list.tabCompletion(true),
    },
  ];
}
