import { QuickInputButton, ThemeIcon } from "vscode";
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
    tooltip: "Show keys (Ctrl + H)",
    run: (list) => list.showKeyList(),
  },
  {
    iconPath: new ThemeIcon("ellipsis"),
    tooltip: "Actions on the selected item (Ctrl + A)",
    run: (list) => list.actions(),
  },
  {
    iconPath: new ThemeIcon("new-folder"),
    tooltip: "New folder in this folder",
    run: (list) => list.newFolder(),
  },
  {
    iconPath: new ThemeIcon("list-tree"),
    tooltip: "Search subfolders too: on/off (Ctrl + F)",
    run: (list) => list.toggleSearch(),
  },
  {
    iconPath: new ThemeIcon("search"),
    tooltip: "Search text in files: on/off (Ctrl + G)",
    run: (list) => list.toggleContents(),
  },
  {
    iconPath: new ThemeIcon("sort-precedence"),
    tooltip: "Sort by name, newest or largest (Ctrl + S)",
    run: (list) => list.changeSort(),
  },
  {
    iconPath: new ThemeIcon("eye"),
    tooltip: "Preview the selected file: on/off (Ctrl + P)",
    run: (list) => list.togglePreview(),
  },
  {
    iconPath: new ThemeIcon("bookmark"),
    tooltip: "Bookmarks and recent files (Ctrl + B)",
    run: (list) => list.showPlaces(),
  },
  // The straight arrows are for ← and →, which go up and into folders.
  {
    iconPath: new ThemeIcon("discard"),
    tooltip: `Back to the folder before (${BACK_KEY})`,
    run: (list) => list.goBack(),
  },
  {
    iconPath: new ThemeIcon("redo"),
    tooltip: `Forward again (${FORWARD_KEY})`,
    run: (list) => list.goForward(),
  },
  {
    iconPath: new ThemeIcon("arrow-left"),
    tooltip: "Go up to the parent folder (←)",
    run: (list) => list.stepOut(),
  },
  {
    iconPath: new ThemeIcon("arrow-right"),
    tooltip: "Go into the folder (→)",
    run: (list) => list.stepIn(),
  },
];

/** The keys that can be used now. */
export function listKeys(list: FileBrowser): Key[] {
  const up = {
    key: "←",
    does: "Up to the parent folder",
    run: () => list.stepOut(),
  };
  const into = {
    key: "→",
    does: "Into the folder",
    run: () => list.stepIn(),
  };
  const back = {
    key: BACK_KEY,
    does: "Back to the folder before",
    run: () => list.goBack(),
  };
  const forward = {
    key: FORWARD_KEY,
    does: "Forward again",
    run: () => list.goForward(),
  };
  const bookmarks = {
    key: "Ctrl + B",
    does: "Bookmarks and recent files",
    run: () => list.showPlaces(),
  };
  const sort = {
    key: "Ctrl + S",
    does: "Sort by name, newest or largest",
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
          ? "Search this folder only"
          : "Search subfolders",
      run: () => list.toggleSearch(),
    },
    {
      key: "Ctrl + G",
      does:
        list.search === "contents"
          ? "Stop searching in files"
          : "Search text in files",
      run: () => list.toggleContents(),
    },
    {
      key: "Ctrl + A",
      does: "Actions (copy, rename, delete…)",
      run: () => list.actions(),
    },
    ...(list.searching
      ? []
      : [
          {
            key: "Ctrl + M",
            does: "Mark or unmark, to act on several items",
            run: () => list.toggleMark(),
          },
        ]),
    ...(list.searching ? [] : [sort]),
    {
      key: OPEN_TO_SIDE_KEY,
      does: "Open the file to the side",
      run: () => list.openActiveToSide(),
    },
    {
      key: "Ctrl + P",
      does: previewWanted()
        ? "Stop previewing files"
        : "Preview the selected file",
      run: () => list.togglePreview(),
    },
    {
      key: "Ctrl + I",
      does: dotfilesHidden()
        ? "Show dotfiles"
        : "Hide dotfiles (names starting with .)",
      run: () => list.toggleDotfiles(),
    },
    {
      key: "Ctrl + D",
      does: "Change the date format",
      run: () => list.changeDateFormat(),
    },
    {
      key: "Ctrl + U",
      does: "Calculate the size of the selected folder (on . all folders here)",
      run: () => list.calculateSelectedSize(),
    },
    bookmarks,
    up,
    into,
    back,
    forward,
    {
      key: "Tab",
      does: "Complete the name",
      run: () => list.tabCompletion(true),
    },
  ];
}
