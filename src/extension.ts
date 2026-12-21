import * as vscode from "vscode";
import {
  Uri,
  FileType,
  InputBoxValidationSeverity,
  QuickInputButton,
  ThemeIcon,
  ViewColumn,
} from "vscode";
import * as FS from "fs";
import * as OS from "os";
import * as OSPath from "path";

import { Result, None, Option, Some } from "@bodil/opt";
import { chooseDateFormat } from "./dates";
import {
  chooseMarkedAction,
  confirmDelete,
  countItems,
  MarkedAction,
} from "./marks";
import { Key, chooseKey, closeKeyList, keyHint, showKeys } from "./hint";
import { loadCharWidths } from "./measure";
import { Path, endsWithPathSeparator, isPartOfNetworkPath } from "./path";
import { Rules } from "./filter";
import {
  FileItem,
  bestMatch,
  detailsWanted,
  fileRecordCompare,
  itemActionsButton,
  dotItem,
  isDot,
  itemIsDir,
  nextSortOrder,
  markButton,
  OPEN_TO_SIDE_KEY,
  openToSideButton,
  showMark,
  ownersWanted,
  sortItems,
  sortOrder,
  describe,
  updateDescriptions,
} from "./fileitem";
import { lookUpOwner } from "./owners";
import { addPlace, choosePlace, places, removeSelectedPlace } from "./places";
import { Preview, previewWanted, togglePreview } from "./preview";
import { activeUri, recentFiles, trackRecent } from "./recent";
import { Saving, saveTo, savingOf } from "./save";
import {
  grepWithRipgrep,
  listWithRipgrep,
  ripgrep,
  RipgrepOptions,
} from "./ripgrep";
import {
  ContentMatch,
  grepBelow,
  listBelow,
  matchesGlob,
  parseQuery,
  SearchEnd,
  SearchLimits,
} from "./search";
import {
  SKIP,
  STOP,
  Transfer,
  askName,
  duplicate,
  exists as pathExists,
  renameInVsCode,
  runTransfer,
} from "./transfer";
import { action, Action } from "./action";
import {
  EntryDetails,
  canUseNodeFs,
  chmodAll,
  countTree,
  FolderSize,
  folderSize,
  SubfolderSize,
  shallowSize,
  isWindows,
  modeString,
  octalString,
  parseChmod,
  readAllDetails,
  sizeString,
} from "./stat";

export enum ConfigItem {
  RemoveIgnoredFiles = "removeIgnoredFiles",
  HideDotfiles = "hideDotfiles",
  HideIgnoreFiles = "hideIgnoredFiles",
  IgnoreFileTypes = "ignoreFileTypes",
  LabelIgnoredFiles = "labelIgnoredFiles",
  ShowPermissions = "showPermissions",
  ShowOwner = "showOwner",
  ShowSize = "showSize",
  ShowModified = "showModified",
  DateFormat = "dateFormat",
  SortBy = "sortBy",
  PreviewFiles = "previewFiles",
  RecentMaxItems = "recentMaxItems",
  ShowLinkTarget = "showLinkTarget",
  FolderSizeTimeLimit = "folderSizeTimeLimit",
  Places = "places",
  SearchExclude = "searchExclude",
  SearchUseIgnoreFiles = "searchUseIgnoreFiles",
  SearchMaxItems = "searchMaxItems",
  SearchTimeLimit = "searchTimeLimit",
}

/**
 * The settings read since VS Code could last change them. Reading one takes long enough to notice
 * when it is done for each of thousands of files.
 */
let settings: Map<string, unknown> | undefined;

export function setting<A>(section: string, name: string): A | undefined {
  if (!settings) {
    settings = new Map();
    setImmediate(() => (settings = undefined));
  }
  const key = `${section}.${name}`;
  if (!settings.has(key)) {
    settings.set(key, vscode.workspace.getConfiguration(section).get(name));
  }
  return settings.get(key) as A | undefined;
}

export function config<A>(item: ConfigItem): A | undefined {
  return setting("file-browser-plus", item);
}

/** For example `Σ ≥ 1.2G (3,456+ files, stopped after 10s)`. */
function sizeText(size: FolderSize, timeNote: string): string {
  const { bytes, files, unreadable, timedOut } = size;
  const notes = [
    `${files.toLocaleString("en-US")}${timedOut ? "+" : ""} file${files === 1 && !timedOut ? "" : "s"}`,
  ];
  if (unreadable > 0) {
    notes.push(`${unreadable.toLocaleString("en-US")} unreadable`);
  }
  if (timedOut) {
    notes.push(timeNote);
  }
  const atLeast = timedOut || unreadable > 0 ? "≥ " : "";
  return `Σ ${atLeast}${sizeString(bytes)} (${notes.join(", ")})`;
}

/** What is known of the size of a folder. */
type ShownSize =
  /** While it is being calculated. */
  | { text: string }
  /** `note` tells why it is not complete, if so. */
  | { size: FolderSize; note: string };

/** Only made for those that are shown, as formatting numbers is slow. */
function shownText(shown: ShownSize | undefined): string | undefined {
  return (
    shown && ("size" in shown ? sizeText(shown.size, shown.note) : shown.text)
  );
}

/** Of how many folders to remember the size. More would take too much memory. */
const MAX_FOLDER_SIZES = 100000;

/** What a permission change applies to. */
interface PermissionTargets {
  paths: string[];
  recursive: boolean;
  /** Whether any of the paths is a folder. */
  hasFolder: boolean;
  description: string;
}

let active: Option<FileBrowser> = None;

function setContext(state: boolean) {
  vscode.commands.executeCommand("setContext", "inFileBrowserPlus", state);
}

/** Fails when the reason is another one than that nothing exists there. */
async function statIfExists(uri: Uri): Promise<vscode.FileStat | undefined> {
  try {
    return await vscode.workspace.fs.stat(uri);
  } catch (error) {
    if (
      error instanceof vscode.FileSystemError &&
      error.code === "FileNotFound"
    ) {
      return undefined;
    }
    throw error;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** In folders with more items, the list is not sent again for each typed character. */
const MANY_ITEMS = 1000;
/** At most this many items are listed for a pattern such as `*.ts`. */
const MAX_SHOWN = 5000;
/** At most this many lines are listed when searching in files. */
const MAX_MATCHES = 2000;
/** At most this many folders are kept to go back to. */
const MAX_HISTORY = 100;
const isMac = process.platform === "darwin";
const BACK_KEY = isMac ? "Ctrl + -" : "Alt + ←";
const FORWARD_KEY = isMac ? "Ctrl + Shift + -" : "Alt + →";

/**
 * The folders to go back and forward to (like a web browser). Kept while the window is open, so
 * that Alt+← still works after the list was closed and opened again.
 */
const history = {
  /** The folder listed last. */
  visited: undefined as Path | undefined,
  back: [] as Path[],
  forward: [] as Path[],
  /** The item selected in each folder when leaving it. */
  selected: new Map<string, string>(),
};

/** An item for a line found in a file of `folder`, to open the file there. */
function matchItem(match: ContentMatch, folder: Uri, text: string): FileItem {
  const item = new FileItem(
    [match.file, FileType.File],
    folder,
    match.line + 1,
  );
  describe(item, match.text.trim());
  item.buttons = item.buttons?.filter((button) => button !== markButton);
  item.alwaysShow = true;
  // ripgrep counts bytes, but an editor counts characters.
  const ignoreCase = text === text.toLowerCase();
  const column = (ignoreCase ? match.text.toLowerCase() : match.text).indexOf(
    text,
  );
  item.position = new vscode.Position(
    match.line,
    column >= 0 ? column : match.column,
  );
  return item;
}

/** Whether names that start with `.` are left out. Until the window is closed. */
let dotfilesHidden = false;

/** `a.ts:12` or `a.ts:12:5`: the file, and the position (counted from 0). */
function splitLine(
  value: string,
): { file: string; position: vscode.Position } | undefined {
  const match = /^(.+?):(\d+)(?::(\d+))?$/.exec(value);
  if (!match) {
    return undefined;
  }
  const [, file, line, column] = match;
  const position = new vscode.Position(
    Math.max(0, +line - 1),
    Math.max(0, (+column || 1) - 1),
  );
  return { file, position };
}

const isDotfile = (name: string) => /(^|\/)\./.test(name);

interface AutoCompletion {
  index: number;
  items: FileItem[];
}

class FileBrowser {
  current: vscode.QuickPick<FileItem>;
  path: Path;
  file: Option<string>;
  items: FileItem[] = [];
  pathHistory: { [path: string]: Option<string> };
  /** True while going back or forward, so that the move is not added to the history. */
  private historyStep = false;
  inActions: boolean = false;
  keepAlive: boolean = false;
  private visible = false;
  /** Whether the first folder has been listed. */
  private ready = false;
  /** How many `onDidHide` events are still to come from `hide()`. */
  private ownHides = 0;
  updating: boolean = false;
  /** Increased for every `update()`, so an older one can tell that it is stale. */
  updateJob: number = 0;
  /** The folder whose contents are in `items`, or undefined when something else is listed. */
  listed?: Path;
  /** True from clearing the typed text until VS Code confirms it with an empty value. */
  clearingValue: boolean = false;
  disposed: boolean = false;
  autoCompletion?: AutoCompletion;
  /** What is searched in the subfolders: the names of files and folders, or text in files. */
  search?: "names" | "contents";
  /** Whether `items` are those of all subfolders (or lines in their files). */
  get searching(): boolean {
    return this.search !== undefined;
  }
  /** Increased for every search in files, so an older one can tell that it is stale. */
  private grepJob = 0;
  private grepTimer?: NodeJS.Timeout;
  /** The list last sent while searching names, so as to send it only when it changes. */
  private shownSearch?: FileItem[];
  /** True while the subfolders are still being read. */
  walking: boolean = false;
  /** The item that was selected for the typed text, not by the user. */
  suggested?: FileItem;
  /** The item to copy or move once its new folder is chosen. */
  transfer?: { items: Transfer[]; move: boolean };
  /** The names of the marked items of the listed folder. */
  private marked = new Set<string>();
  private markedIn?: Path;
  /** While the actions of `.` or `..` are shown: the folder and the item to go back to. */
  private returnTo?: { path: Path; name: string };
  /** The size of all marked items, or that it is being calculated. */
  private markedSize?: string;
  /** The file to compare with the one that the user chooses next. */
  comparing?: { uri: Uri; name: string };
  private preview = new Preview();
  /** Watches the listed folder, to list it again when something in it changes. */
  private watcher?: { path: Path; watcher: vscode.FileSystemWatcher };
  private watchTimer?: NodeJS.Timeout;
  /** The list for many items, which stays the same while typing (see `MANY_ITEMS`). */
  private fixedList?: { items: FileItem[]; shown: FileItem[] };
  /** Computed folder sizes for this session, keyed by the folder's file system path. */
  folderSizes = new Map<string, ShownSize>();
  /** Increased for every folder size calculation, so an older one can tell it is stale. */
  sizeJob: number = 0;
  /** The folder whose size is being calculated. */
  sizingFolder?: { path: string; name: string; parent: Path };

  keysButton: QuickInputButton = {
    iconPath: new ThemeIcon("keyboard"),
    tooltip: "Show keys (Ctrl + H)",
  };
  actionsButton: QuickInputButton = {
    iconPath: new ThemeIcon("ellipsis"),
    tooltip: "Actions on the selected item (Ctrl + A)",
  };
  newFolderButton: QuickInputButton = {
    iconPath: new ThemeIcon("new-folder"),
    tooltip: "New folder in this folder",
  };
  searchButton: QuickInputButton = {
    iconPath: new ThemeIcon("list-tree"),
    tooltip: "Search subfolders too: on/off (Ctrl + F)",
  };
  contentsButton: QuickInputButton = {
    iconPath: new ThemeIcon("search"),
    tooltip: "Search text in files: on/off (Ctrl + G)",
  };
  sortButton: QuickInputButton = {
    iconPath: new ThemeIcon("sort-precedence"),
    tooltip: "Sort by name, newest or largest (Ctrl + S)",
  };
  previewButton: QuickInputButton = {
    iconPath: new ThemeIcon("eye"),
    tooltip: "Preview the selected file: on/off (Ctrl + P)",
  };
  placesButton: QuickInputButton = {
    iconPath: new ThemeIcon("bookmark"),
    tooltip: "Bookmarks and recent files (Ctrl + B)",
  };
  // The straight arrows are for ← and →, which go up and into folders.
  backButton: QuickInputButton = {
    iconPath: new ThemeIcon("discard"),
    tooltip: `Back to the folder before (${BACK_KEY})`,
  };
  forwardButton: QuickInputButton = {
    iconPath: new ThemeIcon("redo"),
    tooltip: `Forward again (${FORWARD_KEY})`,
  };
  stepOutButton: QuickInputButton = {
    iconPath: new ThemeIcon("arrow-left"),
    tooltip: "Go up to the parent folder (←)",
  };
  stepInButton: QuickInputButton = {
    iconPath: new ThemeIcon("arrow-right"),
    tooltip: "Go into the folder (→)",
  };

  /** With `saving`, the user chooses where to save that new file. */
  constructor(
    path: Path,
    file: Option<string>,
    readonly saving?: Saving,
  ) {
    this.path = path;
    this.file = file;
    this.pathHistory = { [this.path.id]: this.file };
    this.current = vscode.window.createQuickPick();
    // Long names go on there.
    this.current.matchOnDetail = true;
    this.current.buttons = [
      this.keysButton,
      this.actionsButton,
      this.newFolderButton,
      this.searchButton,
      this.contentsButton,
      this.sortButton,
      this.previewButton,
      this.placesButton,
      this.backButton,
      this.forwardButton,
      this.stepOutButton,
      this.stepInButton,
    ];
    this.current.placeholder = "Preparing the file list...";
    this.current.onDidHide(() => {
      if (this.ownHides > 0) {
        // This may arrive only after the list was shown again.
        this.ownHides--;
        return;
      }
      this.visible = false;
      if (!this.keepAlive) {
        this.dispose();
      }
    });
    this.current.onDidAccept(this.onDidAccept.bind(this));
    this.current.onDidChangeValue(this.onDidChangeValue.bind(this));
    this.current.onDidChangeActive(() => this.previewActive());
    this.current.onDidTriggerButton(this.onDidTriggerButton.bind(this));
    this.current.onDidTriggerItemButton(this.onDidTriggerItemButton.bind(this));
    this.update().then(() => {
      this.ready = true;
      this.showHint();
    });
  }

  /** Resolves when the editor is as before a preview, unless `keepPreview` is true. */
  dispose(keepPreview = false): Promise<void> {
    if (!this.inActions && !this.disposed) {
      this.rememberSelection();
    }
    const restored = this.preview.end(!keepPreview);
    this.disposed = true;
    clearTimeout(this.grepTimer);
    this.watcher?.watcher.dispose();
    clearTimeout(this.watchTimer);
    setContext(false);
    this.current.dispose();
    active = None;
    return restored;
  }

  hide() {
    if (this.visible) {
      this.visible = false;
      this.ownHides++;
    }
    this.current.hide();
    setContext(false);
  }

  show() {
    this.visible = true;
    setContext(true);
    this.current.show();
  }

  /** Show the list after another one, with the same item selected as before. */
  private showAgain(selected: readonly FileItem[]) {
    this.show();
    this.keepAlive = false;
    // VS Code selects the first item or none when it shows the list, unless it is sent anew.
    this.current.items = this.current.items.slice();
    this.current.activeItems = selected;
  }

  /** What the user chooses a folder (or the file to compare with) for, if anything. */
  private get choosing(): { verb: string; what: string } | undefined {
    if (this.saving) {
      return { verb: "Save", what: `"${this.saving.name}"` };
    }
    if (this.comparing) {
      return { verb: "Compare", what: `"${this.comparing.name}"` };
    }
    return (
      this.transfer && {
        verb: this.transfer.move ? "Move" : "Copy",
        what:
          this.transfer.items.length === 1
            ? `"${this.transfer.items[0].name}"`
            : countItems(this.transfer.items.length),
      }
    );
  }

  /** The folder whose contents are listed (the parent of the selected item while in actions). */
  folderPath(): Path {
    if (!this.inActions) {
      return this.path;
    }
    if (this.returnTo) {
      return this.returnTo.path;
    }
    const parent = this.path.clone();
    parent.pop();
    return parent;
  }

  /** What can be done now, in one line. */
  private hint(): string {
    if (this.inActions) {
      return keyHint("Enter: run", "←: back to the list");
    }
    if (this.saving) {
      return "Go to a folder with ←/→ or Ctrl + B, then type a file name and press Enter";
    }
    if (this.comparing) {
      return "Go to the other file with ←/→ or Ctrl + B, and press Enter on it";
    }
    if (this.choosing) {
      return `Go to a folder with ←/→ or Ctrl + B, then choose "${this.choosing.verb} … here"`;
    }
    const order =
      canUseNodeFs(this.path.uri) && !this.searching ? sortOrder() : "name";
    const states = [
      {
        names: "Searching subfolders",
        contents: "Searching text in files",
        none: "",
      }[this.search ?? "none"],
      { name: "", modified: "Newest first", size: "Largest first" }[order],
      this.marked.size > 0
        ? `${this.marked.size} marked${this.markedSize ? ` (${this.markedSize})` : ""}, Ctrl + A: actions on them`
        : "",
      previewWanted() ? "Preview on" : "",
      dotfilesHidden ? "Dotfiles hidden" : "",
    ];
    return keyHint(...states.filter((state) => state), "Ctrl + H: show keys");
  }

  /** Show the hint below the input, or inside it in versions of VS Code that can't. */
  private showHint() {
    const shown = showKeys(this.current, this.hint());
    if (this.ready) {
      const text = this.saving
        ? "Type a file name to save in this folder"
        : this.search === "contents"
          ? "Type the text to find (add a pattern such as *.ts to look in those files only)"
          : this.searching
            ? "Type a part of a path, a pattern such as *.ts, or end with / for folders only"
            : "Type a file name here to search or open a new file";
      this.current.placeholder = shown ? text : `${this.hint()} · ${text}`;
    }
  }

  /** The keys that can be used now. */
  private keys(): Key[] {
    const up = {
      key: "←",
      does: "Up to the parent folder",
      run: () => this.stepOut(),
    };
    const into = {
      key: "→",
      does: "Into the folder",
      run: () => this.stepIn(),
    };
    const back = {
      key: BACK_KEY,
      does: "Back to the folder before",
      run: () => this.goBack(),
    };
    const forward = {
      key: FORWARD_KEY,
      does: "Forward again",
      run: () => this.goForward(),
    };
    const bookmarks = {
      key: "Ctrl + B",
      does: "Bookmarks and recent files",
      run: () => this.showPlaces(),
    };
    const sort = {
      key: "Ctrl + S",
      does: "Sort by name, newest or largest",
      run: () => this.changeSort(),
    };
    if (this.choosing) {
      return [sort, bookmarks, up, into, back, forward];
    }
    return [
      {
        key: "Ctrl + F",
        does:
          this.search === "names"
            ? "Search this folder only"
            : "Search subfolders",
        run: () => this.toggleSearch(),
      },
      {
        key: "Ctrl + G",
        does:
          this.search === "contents"
            ? "Stop searching in files"
            : "Search text in files",
        run: () => this.toggleContents(),
      },
      {
        key: "Ctrl + A",
        does: "Actions (copy, rename, delete…)",
        run: () => this.actions(),
      },
      ...(this.searching
        ? []
        : [
            {
              key: "Ctrl + M",
              does: "Mark or unmark, to act on several items",
              run: () => this.toggleMark(),
            },
          ]),
      ...(this.searching ? [] : [sort]),
      {
        key: OPEN_TO_SIDE_KEY,
        does: "Open the file to the side",
        run: () => this.openActiveToSide(),
      },
      {
        key: "Ctrl + P",
        does: previewWanted()
          ? "Stop previewing files"
          : "Preview the selected file",
        run: () => this.togglePreview(),
      },
      {
        key: "Ctrl + I",
        does: dotfilesHidden
          ? "Show dotfiles"
          : "Hide dotfiles (names starting with .)",
        run: () => this.toggleDotfiles(),
      },
      {
        key: "Ctrl + D",
        does: "Change the date format",
        run: () => this.changeDateFormat(),
      },
      {
        key: "Ctrl + U",
        does: "Calculate the size of the selected folder (on . all folders here)",
        run: () => this.calculateSelectedSize(),
      },
      bookmarks,
      up,
      into,
      back,
      forward,
      {
        key: "Tab",
        does: "Complete the name",
        run: () => this.tabCompletion(true),
      },
    ];
  }

  async showKeyList() {
    if (this.inActions || this.updating) {
      return;
    }
    const selected = this.current.activeItems;
    this.keepAlive = true;
    this.hide();
    const key = await chooseKey(this.keys());
    this.showAgain(selected);
    await key?.run();
  }

  private title(): string {
    const path = this.path.fsPath;
    if (this.inActions) {
      return path;
    }
    if (this.search === "contents") {
      return `Text in files: ${path} and subfolders`;
    }
    if (this.searching) {
      return `${path} and subfolders`;
    }
    const choosing = this.choosing;
    const to = this.comparing ? "with" : "to";
    return choosing ? `${choosing.verb} ${choosing.what} ${to}: ${path}` : path;
  }

  /**
   * List the current path. The typed text is cleared, unless `keepValue` is true. With
   * `keepScroll`, the list stays where it was scrolled to.
   */
  async update(keepValue = false, keepScroll = false) {
    // FIXME: temporary and UGLY fix of https://github.com/bodil/vscode-file-browser/issues/35.
    // Brought in from here https://github.com/atariq11700/vscode-file-browser/commit/a2525d01f262f17dac2c478e56640c9ce1f65713.
    // this.current.enabled = false;
    // `updating` keeps the value reset below from being handled as typing
    // (https://github.com/bodil/vscode-file-browser/pull/57).
    const job = ++this.updateJob;
    const isStale = () => this.disposed || this.updateJob !== job;
    this.updating = true;
    this.listed = undefined;
    // Clear the text before `show()`, which sends the pending changes to VS Code.
    this.walking = false;
    if (!keepValue) {
      this.clearingValue ||= this.current.value !== "";
      this.current.value = "";
    }
    this.current.keepScrollPosition = keepScroll;
    this.visible = true;
    this.current.show();
    this.current.busy = true;
    this.current.title = this.title();
    if (!this.inActions) {
      this.returnTo = undefined;
      if (this.searching || this.choosing) {
        this.unmarkAll();
      }
      this.recordVisit();
    }
    this.showHint();

    try {
      await this.loadItems(this.path.clone(), isStale);
    } catch (error) {
      if (!isStale()) {
        // Don't leave the previous folder's items under the new title.
        this.items = [];
        this.current.items = [];
        vscode.window.showErrorMessage(
          `Can't list "${this.path.fsPath}": ${errorMessage(error)}`,
        );
      }
    }
    if (isStale()) {
      return;
    }
    this.current.enabled = true;
    this.current.busy = this.walking;
    this.updating = false;
    // Handle what was typed while loading.
    if (this.current.value !== "" && !this.clearingValue) {
      this.onDidChangeValue(this.current.value);
    }
    this.previewActive();
  }

  /** List `path`, or its actions, unless `isStale()` becomes true before it is loaded. */
  private async loadItems(path: Path, isStale: () => boolean) {
    const nodeFs = canUseNodeFs(path.uri);
    const canChmod = nodeFs && !isWindows;
    const stat = await statIfExists(path.uri);
    const hint = this.inActions && canChmod ? await this.modeHint(path) : "";
    if (isStale()) {
      return;
    }
    if (
      stat &&
      this.inActions &&
      (stat.type & FileType.File) === FileType.File
    ) {
      this.items = [
        action("$(file) Open this file", Action.OpenFile),
        action(
          "$(split-horizontal) Open this file to the side",
          Action.OpenFileBeside,
        ),
        action("$(go-to-file) Open with…", Action.OpenWith),
        action("$(diff) Compare with…", Action.CompareWith),
        action("$(bookmark) Bookmark this file", Action.AddPlace),
        action("$(files) Copy this file to…", Action.CopyTo),
        action("$(copy) Duplicate this file", Action.Duplicate),
        action("$(arrow-swap) Move this file to…", Action.MoveTo),
        action("$(edit) Rename this file", Action.RenameFile),
        action("$(trash) Delete this file", Action.DeleteFile),
      ];
      if (canChmod) {
        this.items.push(
          action(`$(key) Change permissions${hint}`, Action.ChangePermissions),
        );
      }
      this.items.push(
        action("$(clippy) Copy the path of this file", Action.CopyPath),
        ...this.relativePathAction(path),
        ...this.revealAction(path),
        action(
          "$(terminal) Open a terminal in this folder",
          Action.OpenTerminal,
        ),
        action("$(new-file) New file in this folder", Action.NewFile),
        action("$(new-folder) New folder in this folder", Action.NewFolderHere),
      );
      this.current.items = this.items;
    } else if (
      stat &&
      this.inActions &&
      (stat.type & FileType.Directory) === FileType.Directory
    ) {
      this.items = [
        action("$(folder-opened) Open this folder", Action.OpenFolder),
        action(
          "$(folder-opened) Open this folder in a new window",
          Action.OpenFolderInNewWindow,
        ),
        ...(this.inWorkspace(path)
          ? []
          : [
              action(
                "$(root-folder) Add this folder to the workspace",
                Action.AddToWorkspace,
              ),
            ]),
        action("$(bookmark) Bookmark this folder", Action.AddPlace),
        action("$(files) Copy this folder to…", Action.CopyTo),
        action("$(copy) Duplicate this folder", Action.Duplicate),
        action("$(arrow-swap) Move this folder to…", Action.MoveTo),
        action("$(edit) Rename this folder", Action.RenameFile),
        action("$(trash) Delete this folder", Action.DeleteFile),
      ];
      if (nodeFs) {
        this.items.push(
          action("$(dashboard) Calculate folder size", Action.FolderSize),
        );
      }
      if (canChmod) {
        this.items.push(
          action(`$(key) Change permissions${hint}`, Action.ChangePermissions),
        );
      }
      this.items.push(
        action("$(clippy) Copy the path of this folder", Action.CopyPath),
        ...this.relativePathAction(path),
        ...this.revealAction(path),
        action(
          "$(terminal) Open a terminal in this folder",
          Action.OpenTerminal,
        ),
        action("$(new-file) New file in the parent folder", Action.NewFile),
        action(
          "$(new-folder) New folder in the parent folder",
          Action.NewFolderHere,
        ),
      );
      if (this.returnTo) {
        this.items = this.dotActions(this.items, this.returnTo.name);
      }
      this.current.items = this.items;
    } else if (
      stat &&
      (stat.type & FileType.Directory) === FileType.Directory
    ) {
      if (this.search === "contents") {
        this.items = [];
        this.listed = path;
        this.current.items = [];
      } else if (this.searching) {
        await this.loadSubfolders(path, isStale);
      } else {
        await this.loadFolder(path, isStale);
      }
    } else {
      this.items = [
        action("$(new-folder) Create this folder", Action.NewFolder),
      ];
      this.current.items = this.items;
    }
  }

  /** Only for what is inside a folder of the workspace. */
  private relativePathAction(path: Path): FileItem[] {
    const root = vscode.workspace.getWorkspaceFolder(path.uri);
    return root && !new Path(root.uri).equals(path)
      ? [action("$(clippy) Copy the relative path", Action.CopyRelativePath)]
      : [];
  }

  /** Not over SSH, where the file manager would open on the other computer, if at all. */
  private revealAction(path: Path): FileItem[] {
    const remote = vscode.env.remoteName;
    if (
      !canUseNodeFs(path.uri) ||
      vscode.env.uiKind !== vscode.UIKind.Desktop ||
      (remote !== undefined && remote !== "wsl")
    ) {
      return [];
    }
    const name =
      isWindows || remote === "wsl"
        ? "Windows File Explorer"
        : process.platform === "darwin"
          ? "Finder"
          : "the file manager";
    return [action(`$(folder-library) Show in ${name}`, Action.RevealInOS)];
  }

  private async loadFolder(path: Path, isStale: () => boolean) {
    const records = await vscode.workspace.fs.readDirectory(path.uri);
    records.sort(fileRecordCompare);
    let items = records
      .filter(([name]) => !(dotfilesHidden && isDotfile(name)))
      .map((entry) => {
        const item = new FileItem(entry, path.uri);
        this.showFolderSize(item, OSPath.join(path.fsPath, item.name));
        return item;
      });
    items = (await this.ignoreFilter(path))(items);
    if (canUseNodeFs(path.uri) && detailsWanted()) {
      // The details usually arrive at once. If not, show the names without them and fill
      // them in later.
      const loading = this.loadDetails(path, items, isStale);
      await Promise.race([
        loading,
        new Promise((resolve) => setTimeout(resolve, 150)),
      ]);
      sortItems(items);
    }
    if (isStale()) {
      return;
    }
    updateDescriptions(items);
    this.keepMarks(items, path);
    if (this.choosing) {
      const { verb, what } = this.choosing;
      const run = this.saving ? Action.SaveHere : Action.TransferHere;
      items.unshift(
        ...(this.comparing
          ? []
          : [action(`$(check) ${verb} ${what} here`, run)]),
        action("$(close) Cancel", Action.CancelTransfer),
      );
    }
    if (!this.comparing && !this.saving && !this.transfer) {
      const size = shownText(this.folderSizes.get(path.fsPath));
      items.unshift(dotItem(".", path.uri, size));
    }
    if (!path.atTop()) {
      const first = items.findIndex(
        (item) => item.action === undefined || isDot(item),
      );
      const at = first < 0 ? items.length : first;
      const isAfterDot = first >= 0 && isDot(items[first]);
      items.splice(
        at + (isAfterDot ? 1 : 0),
        0,
        dotItem("..", path.parent().uri),
      );
    }
    this.items = items;
    this.listed = path;
    this.watch(path);
    this.current.items = items;
    const selected = items.filter(
      (item) =>
        (item.action === undefined || isDot(item)) &&
        this.file.value === item.name,
    );
    this.current.activeItems =
      selected.length > 0 || this.choosing ? selected : this.firstItem();
  }

  /** The first file or folder, which is selected instead of `.` when nothing else is. */
  private firstItem(): FileItem[] {
    const first = this.items.find((item) => item.action === undefined);
    return first ? [first] : [];
  }

  /**
   * Of the actions on a folder, those for `.` or `..`. None that would copy, move or remove it,
   * as the user may take it for something in the list.
   */
  private dotActions(items: FileItem[], name: string): FileItem[] {
    const without = [
      Action.CopyTo,
      Action.MoveTo,
      Action.Duplicate,
      Action.RenameFile,
      Action.DeleteFile,
      Action.NewFile,
      Action.NewFolderHere,
      ...(name === ".." ? [Action.FolderSize] : []),
    ];
    return [
      ...items.filter((item) => !without.includes(item.action!)),
      ...(name === "."
        ? [
            action("$(new-file) New file in this folder", Action.NewFile),
            action(
              "$(new-folder) New folder in this folder",
              Action.NewFolderHere,
            ),
          ]
        : []),
    ];
  }

  /** Go back from the actions to the list, with the same item selected. */
  private leaveActions() {
    if (this.returnTo) {
      this.path = this.returnTo.path.clone();
      this.file = Some(this.returnTo.name);
    } else {
      this.file = this.path.pop();
    }
    this.inActions = false;
  }

  /** List the folder again soon when something in it changes, unless another one is listed. */
  private watch(path: Path) {
    if (this.watcher?.path.equals(path)) {
      return;
    }
    this.watcher?.watcher.dispose();
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(path.uri, "*"),
    );
    const changed = () => {
      clearTimeout(this.watchTimer);
      this.watchTimer = setTimeout(() => this.listAgain(path), 500);
    };
    watcher.onDidCreate(changed);
    watcher.onDidDelete(changed);
    watcher.onDidChange(changed);
    this.watcher = { path, watcher };
  }

  /** While the folder is listed again because something in it changed. */
  private relisting?: Promise<void>;

  /**
   * Run `run` for a key or a button. The user can't know that the list is being updated just then,
   * so it waits for that instead of being ignored.
   */
  async whenListed(run: () => unknown) {
    if (this.relisting) {
      await this.relisting;
      if (this.disposed) {
        return;
      }
    }
    await run();
  }

  /** List the folder again, keeping the typed text, the selected item and the scrolling. */
  private async listAgain(path: Path) {
    if (this.disposed || !this.listed?.equals(path) || this.searching) {
      return;
    }
    if (!this.visible || this.keepAlive || this.updating || this.inActions) {
      // Later, when the list is back.
      this.watchTimer = setTimeout(() => this.listAgain(path), 1000);
      return;
    }
    const active = this.current.activeItems[0];
    this.file =
      active && (active.action === undefined || isDot(active))
        ? Some(active.name)
        : this.file;
    const relist = async () => {
      await this.update(true, true);
      const same =
        active && this.current.items.find((item) => item.name === active.name);
      if (same && !this.updating) {
        this.current.activeItems = [same];
      }
    };
    const relisting = relist().finally(() => {
      if (this.relisting === relisting) {
        this.relisting = undefined;
      }
    });
    this.relisting = relisting;
    await relisting;
  }

  /** A function that labels or removes ignored files, as set in the settings. */
  private async ignoreFilter(
    path: Path,
  ): Promise<(items: FileItem[]) => FileItem[]> {
    let rules: Rules | undefined;
    if (config(ConfigItem.HideIgnoreFiles)) {
      try {
        rules = await Rules.forPath(path);
      } catch (error) {
        // An unreadable ignore file should not keep the folder from being listed.
        console.warn(
          `Ignore rules for "${path.fsPath}": ${errorMessage(error)}`,
        );
      }
    }
    const remove = config(ConfigItem.RemoveIgnoredFiles);
    return (items) => {
      const labelled = rules ? rules.filter(path, items) : items;
      return remove ? labelled.filter((item) => item.alwaysShow) : labelled;
    };
  }

  /** List everything under `path`. What is found first is shown while the rest is read. */
  private async loadSubfolders(path: Path, isStale: () => boolean) {
    const useRipgrep = canUseNodeFs(path.uri) && ripgrep() !== undefined;
    // ripgrep reads the ignore files itself.
    let filter = useRipgrep
      ? await this.ignoreFilter(path)
      : await this.searchFilter(path);
    const maxItems = config<number>(ConfigItem.SearchMaxItems) ?? 20000;
    const seconds = config<number>(ConfigItem.SearchTimeLimit) ?? 5;
    const limits = this.searchLimits(maxItems);
    const recent = this.recentBelow(path);
    const depth = (name: string) => name.split("/").length;
    // Recent files first, the latest first, then the nearest.
    const rank = (item: FileItem) =>
      recent.get(item.name) ?? Number.MAX_SAFE_INTEGER;
    const ordered = (items: FileItem[]) =>
      items.sort(
        (left, right) =>
          rank(left) - rank(right) ||
          depth(left.name) - depth(right.name) ||
          fileRecordCompare(
            [left.name, left.fileType ?? FileType.Unknown],
            [right.name, right.fileType ?? FileType.Unknown],
          ),
      );
    const found: FileItem[] = [];
    const onEntries = (entries: [string, FileType][]) => {
      const shown = entries.filter(
        ([name]) => !(dotfilesHidden && isDotfile(name)),
      );
      for (const item of filter(
        shown.map((entry) => new FileItem(entry, path.uri)),
      )) {
        // List only what matches the typed text.
        item.alwaysShow = false;
        describe(item, item.ignoredLabel ?? "");
        item.buttons = item.buttons?.filter((button) => button !== markButton);
        found.push(item);
      }
    };
    const publish = () => {
      if (isStale() || this.updating) {
        return;
      }
      const active = this.current.activeItems[0];
      this.items = ordered(found.slice());
      this.refreshList();
      if (this.current.value !== "" && (!active || active === this.suggested)) {
        // There may be a better match now.
        this.onDidChangeValue(this.current.value);
      }
    };

    // Show the list now and then, ever less often, as sending a long one takes a while.
    let delay = 500;
    let timer = setTimeout(function tick() {
      publish();
      delay *= 2;
      timer = setTimeout(tick, delay);
    }, delay);
    this.walking = true;
    const walkSlowly = () => listBelow(path.uri, limits, onEntries, isStale);
    const listing = useRipgrep
      ? listWithRipgrep(
          path.fsPath,
          this.ripgrepOptions([]),
          limits,
          onEntries,
          isStale,
        ).catch((error) => {
          console.warn(`Can't run ripgrep: ${errorMessage(error)}`);
          found.length = 0;
          return this.searchFilter(path).then((slowFilter) => {
            filter = slowFilter;
            return walkSlowly();
          });
        })
      : walkSlowly();
    const walk = listing.then((end) => {
      clearTimeout(timer);
      if (isStale()) {
        return;
      }
      this.walking = false;
      this.current.busy = false;
      if (end === "maxItems") {
        this.current.title = `${this.title()} (only the first ${maxItems} items)`;
      } else if (end === "timeLimit") {
        this.current.title = `${this.title()} (incomplete: stopped after ${seconds}s)`;
      }
      publish();
    });
    await Promise.race([
      walk,
      new Promise((resolve) => setTimeout(resolve, 300)),
    ]);
    if (!isStale()) {
      this.items = ordered(found.slice());
      this.listed = path;
      this.current.items = this.items;
      this.shownSearch = this.items;
    }
  }

  private searchLimits(maxItems: number): SearchLimits {
    return {
      exclude: config<string[]>(ConfigItem.SearchExclude) ?? [],
      maxItems,
      timeLimitMs: (config<number>(ConfigItem.SearchTimeLimit) ?? 5) * 1000,
    };
  }

  private ripgrepOptions(globs: string[]): RipgrepOptions {
    return {
      exclude: config<string[]>(ConfigItem.SearchExclude) ?? [],
      useIgnoreFiles: config<boolean>(ConfigItem.SearchUseIgnoreFiles) ?? true,
      hidden: !dotfilesHidden,
      globs,
    };
  }

  /** Without ripgrep: like `ignoreFilter`, also leaving out what the ignore file lists. */
  private async searchFilter(
    path: Path,
  ): Promise<(items: FileItem[]) => FileItem[]> {
    const label = await this.ignoreFilter(path);
    if (!(config<boolean>(ConfigItem.SearchUseIgnoreFiles) ?? true)) {
      return label;
    }
    const rules = await Rules.forPath(path).catch(() => undefined);
    return (items) =>
      label(rules ? items.filter((item) => !rules.ignores(path, item)) : items);
  }

  /**
   * The recent files under `folder`, by their paths relative to it, with `/`, each with its
   * place in the recent files (0 for the latest).
   */
  private recentBelow(folder: Path): Map<string, number> {
    if (folder.uri.scheme !== "file") {
      return new Map();
    }
    const base = folder.fsPath.endsWith(OSPath.sep)
      ? folder.fsPath
      : folder.fsPath + OSPath.sep;
    const fold = (path: string) => (isWindows ? path.toLowerCase() : path);
    const below = new Map<string, number>();
    recentFiles().forEach((file, index) => {
      if (fold(file).startsWith(fold(base))) {
        below.set(file.slice(base.length).split(OSPath.sep).join("/"), index);
      }
    });
    return below;
  }

  /** Search the text in files soon, unless more is typed before that. */
  private grep(value: string) {
    clearTimeout(this.grepTimer);
    const job = ++this.grepJob;
    const path = this.path.clone();
    const isStale = () =>
      this.disposed ||
      this.grepJob !== job ||
      this.search !== "contents" ||
      !this.listed?.equals(path);
    const words = value.trim().split(/\s+/);
    const globs = words.filter((word) => /[*?]/.test(word));
    const text = words.filter((word) => word && !/[*?]/.test(word)).join(" ");
    if (!text) {
      this.items = [];
      this.current.items = [];
      this.current.busy = false;
      this.current.title = this.title();
      return;
    }
    this.grepTimer = setTimeout(
      () => this.runGrep(path, text, globs, isStale),
      250,
    );
  }

  private async runGrep(
    path: Path,
    text: string,
    globs: string[],
    isStale: () => boolean,
  ) {
    const limits = this.searchLimits(MAX_MATCHES);
    const found: FileItem[] = [];
    const onMatches = (matches: ContentMatch[]) => {
      for (const match of matches) {
        found.push(matchItem(match, path.uri, text));
      }
    };
    let sent = 0;
    const publish = () => {
      if (isStale() || this.updating || found.length === sent) {
        return;
      }
      sent = found.length;
      const active = this.current.activeItems[0];
      this.items = found.slice();
      this.current.keepScrollPosition = sent > 0;
      this.current.items = this.items;
      const same = this.items.find(
        (item) =>
          active?.position &&
          item.name === active.name &&
          item.position?.isEqual(active.position),
      );
      this.current.activeItems = same ? [same] : this.items.slice(0, 1);
    };
    const slowly = () =>
      grepBelow(
        path.uri,
        text,
        globs,
        limits,
        (name) => !(dotfilesHidden && name.split("/").some(isDotfile)),
        onMatches,
        isStale,
      );
    this.current.busy = true;
    this.current.title = this.title();
    const timer = setInterval(publish, 300);
    let end: SearchEnd;
    if (canUseNodeFs(path.uri) && ripgrep()) {
      const options = this.ripgrepOptions(globs);
      end = await grepWithRipgrep(
        path.fsPath,
        text,
        options,
        limits,
        onMatches,
        isStale,
      ).catch((error) => {
        console.warn(`Can't run ripgrep: ${errorMessage(error)}`);
        return slowly();
      });
    } else {
      end = await slowly();
    }
    clearInterval(timer);
    if (isStale()) {
      return;
    }
    sent = -1;
    publish();
    this.current.busy = false;
    const seconds = limits.timeLimitMs / 1000;
    const note =
      end === "maxItems"
        ? ` (only the first ${MAX_MATCHES} lines)`
        : end === "timeLimit"
          ? ` (incomplete: stopped after ${seconds}s)`
          : found.length === 0
            ? " (not found)"
            : "";
    this.current.title = this.title() + note;
  }

  /** Switch between this folder and everything under it, keeping the typed text. */
  async toggleSearch() {
    if (this.inActions || this.updating) {
      return;
    }
    this.search = this.search === "names" ? undefined : "names";
    this.file = None;
    await this.update(true);
  }

  /** Switch between this folder and searching the text in the files under it. */
  async toggleContents() {
    if (this.inActions || this.updating || this.choosing) {
      return;
    }
    const stop = this.search === "contents";
    this.search = stop ? undefined : "contents";
    this.file = None;
    // What was typed to find in files would be taken as a name, or a folder to go to.
    await this.update(!stop);
  }

  /** Sort by the next order and select the first item, keeping the typed text. */
  async changeSort() {
    if (this.inActions || this.updating || this.searching) {
      return;
    }
    if (!canUseNodeFs(this.path.uri)) {
      vscode.window.showInformationMessage(
        "Only files on a disk can be sorted",
      );
      return;
    }
    nextSortOrder();
    this.file = None;
    await this.update(true);
    if (this.current.value === "" && !this.updating) {
      this.current.activeItems = this.firstItem();
    }
  }

  /** Let the user choose how dates are shown, and show the list again with them. */
  async changeDateFormat() {
    if (this.inActions || this.updating) {
      return;
    }
    const selected = this.current.activeItems;
    this.keepAlive = true;
    this.hide();
    try {
      await chooseDateFormat();
    } finally {
      if (this.items.some((item) => item.details)) {
        updateDescriptions(this.items);
      }
      this.showAgain(selected);
    }
  }

  /** Show or hide the names that start with `.`, keeping the typed text. */
  async toggleDotfiles() {
    if (this.inActions || this.updating) {
      return;
    }
    dotfilesHidden = !dotfilesHidden;
    const active = this.current.activeItems[0];
    this.file =
      active && active.action === undefined ? Some(active.name) : None;
    await this.update(true);
  }

  async togglePreview() {
    if (this.inActions || this.choosing) {
      return;
    }
    togglePreview();
    this.showHint();
    if (previewWanted()) {
      this.previewActive();
    } else {
      await this.preview.end(true, true);
    }
  }

  /** Show the selected file behind the list, if the user wants that. */
  private previewActive() {
    const item = this.current.activeItems[0];
    if (
      item &&
      item.action === undefined &&
      !itemIsDir(item) &&
      !(this.disposed || this.inActions || this.updating || this.choosing) &&
      previewWanted()
    ) {
      this.preview.show(this.path.append(item.name).uri, item.position);
    }
  }

  /** Read the details of `items`, and show them as they arrive once the items are listed. */
  private async loadDetails(
    path: Path,
    items: FileItem[],
    isStale: () => boolean,
  ) {
    const byName = new Map(items.map((item) => [item.name, item]));
    const lookups: Promise<void>[] = [];
    let changed = false;
    const refresh = () => {
      if (changed && this.items === items) {
        changed = false;
        sortItems(items);
        updateDescriptions(items);
        this.refreshList();
      }
    };
    // Sending a long list takes a while, during which typing is slow. Only once at the end.
    const timer = setInterval(
      () => (isStale() ? clearInterval(timer) : refresh()),
      items.length > MANY_ITEMS ? 2 ** 31 - 1 : 500,
    );
    await readAllDetails(
      path.fsPath,
      [...byName.keys()],
      (name, details) => {
        const item = byName.get(name);
        if (!item) {
          return;
        }
        item.details = details;
        changed = true;
        if (
          ownersWanted() &&
          details.uid !== undefined &&
          details.gid !== undefined
        ) {
          // Until the names are known, the ids are shown.
          const names = lookUpOwner(details.uid, details.gid);
          if (names) {
            lookups.push(names.then(() => void (changed = true)));
          }
        }
      },
      isStale,
    );
    await Promise.all(lookups);
    clearInterval(timer);
    if (!isStale()) {
      refresh();
    }
  }

  /** ` (now rwxr-xr-x 755)` for `path`, or an empty string. */
  async modeHint(path: Path): Promise<string> {
    // Follow a symbolic link, because changing its permissions changes the target.
    const st = await FS.promises.stat(path.fsPath).catch(() => undefined);
    return st ? ` (now ${modeString(st.mode)} ${octalString(st.mode)})` : "";
  }

  onDidChangeValue(value: string, isAutoComplete = false) {
    const cleared = this.clearingValue && value === "";
    if (cleared) {
      this.clearingValue = false;
    }
    if (this.inActions || this.updating || cleared) {
      return;
    }
    this.clearingValue = false;

    if (!isAutoComplete) {
      this.autoCompletion = undefined;
    }
    if (this.search === "contents") {
      this.grep(value);
      return;
    }

    // While searching, `lib/` is a part of a path to look for, not a folder to step into.
    const jump =
      !this.searching ||
      /^([\\/]|~[\\/]|\.\.[\\/]|[a-z]:)/i.test(value) ||
      this.placeOf(value) !== undefined;
    const folder =
      jump && !isPartOfNetworkPath(value)
        ? endsWithPathSeparator(value).value
        : undefined;
    if (folder === "..") {
      this.stepOut();
    } else if (folder !== undefined) {
      const place = this.placeOf(value);
      if (place) {
        this.goTo(place);
      } else {
        this.stepIntoFolder(this.typedPath(value));
      }
    } else if (this.searching) {
      // VS Code filters the list, unless it is a pattern. Select a file or folder with a
      // matching name, if any, preferring recent files.
      const shown = this.itemsFor(value);
      if (shown !== this.shownSearch) {
        this.shownSearch = shown;
        this.current.keepScrollPosition = false;
        this.current.items = shown;
      }
      const words = parseQuery(value).words;
      const last = words[words.length - 1];
      const recent = this.recentBelow(this.path);
      this.suggested =
        value === ""
          ? undefined
          : ((last ? bestMatch(shown, last, recent) : undefined) ??
            (shown === this.items ? undefined : shown[0]));
      if (this.suggested) {
        this.current.activeItems = [this.suggested];
      }
    } else {
      const shown = this.itemsFor(value);
      if (
        shown !== this.fixedList?.shown ||
        this.current.items.length !== shown.length
      ) {
        this.current.keepScrollPosition = false;
        this.current.items = shown;
      }
      // VS Code lists the "open as new file" item first, as its label is the typed text.
      // Select the best matching existing file instead, so that Enter opens it
      // (https://github.com/bodil/vscode-file-browser/issues/19).
      const selected =
        value === ""
          ? undefined
          : (shown.find((item) => item.action === Action.GoToLine) ??
            this.items.find((item) => item.name === value) ??
            shown.find(
              (item) =>
                item.action === Action.SaveHere && (item.name || item.typed),
            ) ??
            bestMatch(this.items, value) ??
            shown.find(
              (item) =>
                item.action === Action.GoToPlace && item.name.startsWith(value),
            ) ??
            shown.find((item) => item.action === Action.NewFile));
      this.current.activeItems = selected
        ? [selected]
        : value === "" && !this.choosing
          ? this.firstItem()
          : [];
    }
  }

  /** The path that the typed text means when it starts with the short name of a place. */
  private placeOf(value: string): Path | undefined {
    const [, name, rest] = /^([^\\/]+)[\\/](.*)$/.exec(value) ?? [];
    if (name === undefined || this.items.some((item) => item.name === name)) {
      return undefined;
    }
    const below = endsWithPathSeparator(rest).getOr(rest);
    const place = places().get(name);
    return place && below ? place.append(below) : place;
  }

  /**
   * The path meant by the typed text: absolute, under a place or the home folder, or in this
   * folder.
   */
  private typedPath(value: string): Path {
    const place = this.placeOf(value);
    if (place) {
      return place;
    }
    if (/^~[\\/]/.test(value)) {
      return Path.fromFilePath(OSPath.join(OS.homedir(), value.slice(2)));
    }
    if (this.path.uri.scheme === "file") {
      // On Windows, this takes `/` as the root of the current drive.
      return Path.fromFilePath(OSPath.resolve(this.path.fsPath, value));
    }
    const name = endsWithPathSeparator(value).getOr(value);
    return value.startsWith("/")
      ? new Path(this.path.uri.with({ path: name || "/" }))
      : this.path.append(name);
  }

  private inWorkspace(folder: Path): boolean {
    return !!vscode.workspace.workspaceFolders?.some((f) =>
      new Path(f.uri).equals(folder),
    );
  }

  /**
   * `items`, followed by matching places and "open as new file" when the typed text is not the
   * name of an item.
   */
  private itemsFor(value: string): FileItem[] {
    if (this.search === "names") {
      return this.matchingPattern(value) ?? this.items;
    }
    if (!this.searching && this.items.length > MANY_ITEMS) {
      return this.fixedItems();
    }
    if (
      this.searching ||
      value === "" ||
      // `\` alone is the root of the drive, and can be opened.
      (/^\\\\[^\\/]*[\\/]?$/.test(value) && isPartOfNetworkPath(value)) ||
      this.items.some((item) => item.name === value)
    ) {
      return this.items;
    }
    const newItem = {
      label: `$(new-file) ${value}`,
      name: value,
      description: this.saving
        ? "Save here under this name"
        : "Open as new file",
      alwaysShow: true,
      action: this.saving ? Action.SaveHere : Action.NewFile,
    };
    const placeItems = [...places()]
      .filter(([name]) => name.startsWith(value))
      .map(([name, path]) => ({
        label: `$(bookmark) ${name}`,
        name: `${name}/`,
        description: path.fsPath,
        alwaysShow: true,
        action: Action.GoToPlace,
      }));
    return [
      ...this.lineItems(value),
      ...this.items,
      ...placeItems,
      ...(this.transfer || this.comparing ? [] : [newItem]),
    ];
  }

  /**
   * While searching names, for a pattern such as `*.ts` or for folders only (`lib/`), the
   * items that match, which VS Code can't choose itself.
   */
  private matchingPattern(value: string): FileItem[] | undefined {
    const { globs, words, foldersOnly } = parseQuery(value);
    if (globs.length === 0 && !foldersOnly) {
      return undefined;
    }
    const parts = words.map((word) => word.toLowerCase().replace(/\\/g, "/"));
    // For `lib/`, folders named like `lib`, not all those in it.
    const last =
      foldersOnly && !parts[parts.length - 1]?.includes("/") ? parts.pop() : "";
    const shown: FileItem[] = [];
    for (const item of this.items) {
      const name = item.name.toLowerCase();
      if (
        item.action === undefined &&
        !(foldersOnly && !itemIsDir(item)) &&
        globs.every((glob) => matchesGlob(item.name, glob)) &&
        parts.every((part) => name.includes(part)) &&
        (!last || name.slice(name.lastIndexOf("/") + 1).includes(last))
      ) {
        shown.push({ ...item, alwaysShow: true });
        if (shown.length >= MAX_SHOWN) {
          break;
        }
      }
    }
    return shown;
  }

  /** For `a.ts:12`, an item to open `a.ts` at line 12. */
  private lineItems(value: string): FileItem[] {
    const spec = splitLine(value);
    if (!spec || this.choosing) {
      return [];
    }
    const files = this.items.filter(
      (item) => item.action === undefined && !itemIsDir(item),
    );
    const match = /[\\/]/.test(spec.file)
      ? undefined
      : (files.find((item) => item.name === spec.file) ??
        bestMatch(files, spec.file));
    const target = match?.name ?? spec.file;
    return [
      {
        label: `$(go-to-file) ${target}`,
        name: value,
        target,
        description: `Go to line ${spec.position.line + 1}`,
        alwaysShow: true,
        action: Action.GoToLine,
      },
    ];
  }

  /**
   * The list for a folder with many items, which is the same for any typed text. Sending a
   * long list for each typed character would make typing slow.
   */
  private fixedItems(): FileItem[] {
    if (this.fixedList?.items !== this.items) {
      const placeItems = [...places()].map(([name, path]) => ({
        label: `$(bookmark) ${name}`,
        name: `${name}/`,
        description: path.fsPath,
        alwaysShow: false,
        action: Action.GoToPlace,
      }));
      const typedItem = {
        label: this.saving
          ? "$(new-file) Save under the typed name"
          : "$(new-file) Open the typed name as a new file (or name:line)",
        name: "",
        typed: true,
        alwaysShow: true,
        action: this.saving ? Action.SaveHere : Action.NewFile,
      };
      const extra = this.transfer || this.comparing ? [] : [typedItem];
      this.fixedList = {
        items: this.items,
        shown: [...this.items, ...placeItems, ...extra],
      };
    }
    return this.fixedList.shown;
  }

  /** Line up the details again, after the widths of the characters became known. */
  realign() {
    if (this.listed && !this.searching) {
      updateDescriptions(this.items);
      this.refreshList();
    }
  }

  /**
   * The selected item. VS Code reports the first one for a moment after it gets new items, so
   * then it is the one selected by `refreshList()`.
   */
  private selectedItem(): FileItem | undefined {
    const active: FileItem | undefined = this.current.activeItems[0];
    const last = this.lastRefresh;
    return last &&
      Date.now() - last.time < 500 &&
      active === this.current.items[0]
      ? last.active
      : active;
  }

  /** When `refreshList()` ran last, and what was selected then. */
  private lastRefresh?: { active?: FileItem; time: number };

  /** Show changed descriptions, keeping the typed text, the selected item and the scrolling. */
  private refreshList(active = this.selectedItem()) {
    if (!this.listed || this.updating) {
      return;
    }
    this.lastRefresh = { active, time: Date.now() };
    const shown = this.itemsFor(this.current.value);
    this.current.keepScrollPosition = true;
    this.current.items = shown;
    this.shownSearch = shown;
    this.current.activeItems = shown.filter(
      (item) =>
        active && item.name === active.name && item.action === active.action,
    );
  }

  onDidTriggerButton(button: QuickInputButton) {
    if (this.relisting) {
      this.whenListed(() => this.onDidTriggerButton(button));
      return;
    }
    if (button === this.keysButton) {
      this.showKeyList();
    } else if (button === this.stepInButton) {
      this.stepIn();
    } else if (button === this.stepOutButton) {
      this.stepOut();
    } else if (button === this.backButton) {
      this.goBack();
    } else if (button === this.forwardButton) {
      this.goForward();
    } else if (button === this.actionsButton) {
      this.actions();
    } else if (button === this.newFolderButton) {
      this.newFolder();
    } else if (button === this.searchButton) {
      this.toggleSearch();
    } else if (button === this.contentsButton) {
      this.toggleContents();
    } else if (button === this.sortButton) {
      this.changeSort();
    } else if (button === this.previewButton) {
      this.togglePreview();
    } else if (button === this.placesButton) {
      this.showPlaces();
    }
  }

  onDidTriggerItemButton(event: vscode.QuickPickItemButtonEvent<FileItem>) {
    if (this.relisting) {
      this.whenListed(() => {
        const { name, action } = event.item;
        const item = this.items.find(
          (item) => item.name === name && item.action === action,
        );
        if (item) {
          this.onDidTriggerItemButton({ button: event.button, item });
        }
      });
      return;
    }
    if (event.button === openToSideButton && !this.updating) {
      const { name, position } = event.item;
      this.openFile(this.path.append(name).uri, ViewColumn.Beside, position);
    } else if (event.button === itemActionsButton && !this.updating) {
      if (this.choosing) {
        this.askForFolder();
        return;
      }
      this.current.activeItems = [event.item];
      this.actions(!this.marked.has(event.item.name));
    } else if (event.button === markButton && !this.updating) {
      if (this.choosing) {
        this.askForFolder();
        return;
      }
      this.toggleMark(event.item);
    }
  }

  activeItem(): Option<FileItem> {
    return Option.from(this.current.activeItems[0]);
  }

  async stepIntoFolder(folder: Path) {
    if (!this.path.equals(folder)) {
      if (!this.inActions) {
        this.rememberSelection();
      }
      this.path = folder;
      this.file = this.pathHistory[this.path.id] || None;
    }
    this.search = undefined;
    await this.update();
  }

  async stepIn() {
    // The list still shows the previous folder while updating.
    if (this.updating) {
      return;
    }
    this.activeItem().ifSome(async (item) => {
      if (item.action !== undefined) {
        this.runAction(item);
      } else if (item.fileType !== undefined) {
        if ((item.fileType & FileType.Directory) === FileType.Directory) {
          await this.stepIntoFolder(this.path.append(item.name));
        } else if (this.choosing) {
          this.chooseFile(this.path.append(item.name).uri);
        } else if ((item.fileType & FileType.File) === FileType.File) {
          this.path.push(item.name);
          this.file = None;
          this.search = undefined;
          this.inActions = true;
          await this.update();
        }
      }
    });
  }

  /** Remember the selected item, to select it again when coming back to this folder. */
  private rememberSelection() {
    const item = this.current.activeItems[0];
    if (this.listed && !this.searching && item && item.action === undefined) {
      this.pathHistory[this.path.id] = Some(item.name);
      history.selected.set(this.path.id, item.name);
    }
  }

  /** Add the folder listed before to the back history when another folder is listed. */
  private recordVisit() {
    const here = this.path;
    if (this.historyStep) {
      this.historyStep = false;
    } else if (history.visited && !history.visited.equals(here)) {
      history.back.push(history.visited);
      if (history.back.length > MAX_HISTORY) {
        history.back.shift();
      }
      history.forward = [];
    }
    history.visited = here.clone();
    if (!this.markedIn?.equals(here)) {
      this.unmarkAll();
      this.markedIn = here.clone();
    }
  }

  /** Go back to the folder listed before (Alt+←). */
  goBack() {
    return this.walkHistory(history.back, history.forward);
  }

  /** Go forward to the folder left with `goBack()` (Alt+→). */
  goForward() {
    return this.walkHistory(history.forward, history.back);
  }

  private async walkHistory(from: Path[], to: Path[]) {
    if (this.updating || from.length === 0) {
      return;
    }
    if (!this.inActions) {
      this.rememberSelection();
    }
    const target = from.pop()!;
    if (history.visited) {
      to.push(history.visited);
    }
    this.historyStep = true;
    this.inActions = false;
    this.search = undefined;
    this.path = target.clone();
    this.file = Option.from(history.selected.get(this.path.id));
    await this.update();
  }

  async stepOut() {
    if (this.inActions && this.returnTo) {
      this.leaveActions();
      await this.update();
      return;
    }
    this.inActions = false;
    if (!this.path.atTop()) {
      this.rememberSelection();
      this.search = undefined;
      this.file = this.path.pop();
      await this.update();
    }
  }

  /** Mark or unmark `clicked`, or the selected item and go on to the next one. */
  toggleMark(clicked?: FileItem) {
    if (this.inActions || this.updating || this.choosing) {
      return;
    }
    if (this.searching) {
      vscode.window.showInformationMessage(
        "Items can be marked in a folder, not while searching",
      );
      return;
    }
    const item = clicked ?? this.selectedItem();
    if (!item || item.action !== undefined || item.fileType === undefined) {
      return;
    }
    const mark = !this.marked.has(item.name);
    if (mark) {
      this.marked.add(item.name);
    } else {
      this.marked.delete(item.name);
    }
    this.markedSize = undefined;
    showMark(item, mark, this.path.uri);
    // While text is typed, VS Code chooses the order, so the next item is not known.
    const next =
      clicked || this.current.value !== ""
        ? undefined
        : this.items[this.items.indexOf(item) + 1];
    this.refreshList(next ?? item);
    this.showHint();
  }

  private markedItems(): FileItem[] {
    return this.items.filter(
      (item) => item.action === undefined && this.marked.has(item.name),
    );
  }

  private unmarkAll() {
    this.marked.clear();
    this.markedSize = undefined;
  }

  /** Show the marks on new `items`, and forget those of items that are gone or hidden. */
  private keepMarks(items: FileItem[], path: Path) {
    if (this.marked.size === 0) {
      return;
    }
    const count = this.marked.size;
    const kept = items.filter((item) => this.marked.has(item.name));
    this.marked = new Set(kept.map((item) => item.name));
    kept.forEach((item) => showMark(item, true, path.uri));
    if (kept.length !== count) {
      this.markedSize = undefined;
    }
    this.showHint();
  }

  /** Ask what to do with the marked items, and do it. */
  private async markedActions() {
    const items = this.markedItems();
    const names = items.map((item) => item.name);
    const selected = this.current.activeItems;
    this.keepAlive = true;
    this.hide();
    const chosen = await chooseMarkedAction(names, canUseNodeFs(this.path.uri));
    if (chosen === MarkedAction.Delete) {
      if (await confirmDelete(names)) {
        await this.deleteItems(
          items.map((item) => ({
            uri: this.path.append(item.name).uri,
            what: `${itemIsDir(item) ? "folder" : "file"} "${item.name}"`,
            recursive: itemIsDir(item),
          })),
        );
        this.show();
        this.keepAlive = false;
        await this.update();
        return;
      }
    }
    this.showAgain(selected);
    if (chosen === MarkedAction.Copy || chosen === MarkedAction.Move) {
      const move = chosen === MarkedAction.Move;
      this.transfer = {
        move,
        items: items.map((item) => ({
          source: this.path.append(item.name).uri,
          name: item.name,
          isDirectory: itemIsDir(item),
          move,
        })),
      };
      this.file = None;
      await this.update();
    } else if (chosen === MarkedAction.Size) {
      await this.measureMarked();
    } else if (chosen === MarkedAction.Unmark) {
      items.forEach((item) => showMark(item, false, this.path.uri));
      this.unmarkAll();
      this.refreshList(selected[0]);
      this.showHint();
    }
  }

  /** Add up the sizes of the marked items, showing that of each folder next to it. */
  private async measureMarked() {
    const folder = this.path.clone();
    const items = this.markedItems();
    const isSame = () =>
      !this.disposed &&
      this.path.equals(folder) &&
      this.marked.size === items.length &&
      items.every((item) => this.marked.has(item.name));
    this.markedSize = "calculating…";
    this.showHint();
    let total = 0;
    let atLeast = false;
    for (const item of items) {
      if (itemIsDir(item)) {
        const result = await this.measureFolder(item.name);
        if (!result) {
          // Stopped, by another calculation or by leaving the folder.
          if (isSame()) {
            this.markedSize = undefined;
            this.showHint();
          }
          return;
        }
        total += result.bytes;
        atLeast ||= result.timedOut || result.unreadable > 0;
      } else {
        const stat = await statIfExists(folder.append(item.name).uri).catch(
          () => undefined,
        );
        total += stat?.size ?? 0;
        atLeast ||= !stat;
      }
      if (!isSame()) {
        return;
      }
    }
    this.markedSize = `Σ ${atLeast ? "≥ " : ""}${sizeString(total)}`;
    this.showHint();
  }

  /** List the actions on the marked items, or on the selected one if none are or `single`. */
  async actions(single = false) {
    if (this.inActions || this.updating || this.choosing) {
      return;
    }
    if (!single && !this.searching && this.marked.size > 0) {
      await this.markedActions();
      return;
    }
    this.search = undefined;
    await this.activeItem().match(
      async (item) => {
        this.inActions = true;
        if (isDot(item)) {
          this.returnTo = { path: this.path.clone(), name: item.name };
        }
        if (item.name !== ".") {
          this.path.push(item.name);
        }
        this.file = None;
        await this.update();
      },
      async () => {
        this.inActions = true;
        this.file = None;
        await this.update();
      },
    );
  }

  openActiveToSide() {
    if (this.inActions || this.updating) {
      return;
    }
    this.activeItem().ifSome((item) => {
      if (
        item.fileType !== undefined &&
        (item.fileType & FileType.File) === FileType.File
      ) {
        this.openFile(
          this.path.append(item.name).uri,
          ViewColumn.Beside,
          item.position,
        );
      }
    });
  }

  tabCompletion(tabNext: boolean) {
    if (this.inActions || this.updating || this.searching) {
      return;
    }

    if (this.autoCompletion) {
      const length = this.autoCompletion.items.length;
      const step = tabNext ? 1 : -1;
      this.autoCompletion.index =
        (this.autoCompletion.index + length + step) % length;
    } else {
      const value = this.current.value.toLowerCase();
      const items = this.items.filter(
        (i) => i.action === undefined && i.name.toLowerCase().startsWith(value),
      );
      this.autoCompletion = {
        index: tabNext ? 0 : items.length - 1,
        items,
      };
    }

    const newIndex = this.autoCompletion.index;
    const length = this.autoCompletion.items.length;
    if (newIndex < length) {
      // This also checks out when items is empty
      const item = this.autoCompletion.items[newIndex];
      this.current.value = item.name;
      if (length === 1 && item.fileType === FileType.Directory) {
        this.current.value += "/";
      }

      this.onDidChangeValue(this.current.value, true);
    }
  }

  onDidAccept() {
    if (this.relisting) {
      this.whenListed(() => this.onDidAccept());
      return;
    }
    if (this.updating) {
      return;
    }
    this.autoCompletion = undefined;
    this.activeItem().ifSome((item) => {
      if (item.action !== undefined) {
        this.runAction(item);
      } else if (
        item.fileType !== undefined &&
        (item.fileType & FileType.Directory) === FileType.Directory
      ) {
        this.stepIn();
      } else if (this.choosing) {
        this.chooseFile(this.path.append(item.name).uri);
      } else {
        this.openFile(
          this.path.append(item.name).uri,
          ViewColumn.Active,
          item.position,
        );
      }
    });
  }

  /** A file was chosen while choosing a folder, or the file to compare with. */
  private chooseFile(uri: Uri) {
    if (!this.comparing) {
      this.askForFolder();
      return;
    }
    const { uri: left, name } = this.comparing;
    if (new Path(left).equals(new Path(uri))) {
      vscode.window.showInformationMessage(
        "Choose another file to compare with",
      );
      return;
    }
    const title = `${name} ↔ ${OSPath.basename(uri.fsPath)}`;
    this.dispose().then(() =>
      vscode.commands.executeCommand("vscode.diff", left, uri, title),
    );
  }

  openFile(
    uri: Uri,
    column: ViewColumn = ViewColumn.Active,
    position?: vscode.Position,
  ) {
    this.dispose(column === ViewColumn.Active)
      .then(async () => {
        if (uri.scheme === "untitled") {
          const document = await vscode.workspace.openTextDocument(uri);
          await vscode.window.showTextDocument(document, column);
        } else {
          // Also opens what is not text, such as images and notebooks.
          const selection = position && new vscode.Range(position, position);
          const options = { viewColumn: column, selection };
          await vscode.commands.executeCommand("vscode.open", uri, options);
        }
      })
      // The last preview may be of another file than the opened one.
      .finally(() => this.preview.closeShown(uri))
      .then(undefined, (error) =>
        vscode.window.showErrorMessage(
          `Can't open "${uri.fsPath}": ${errorMessage(error)}`,
        ),
      );
  }

  /**
   * Open `uri` as a new, unsaved file, or the file itself when it already exists. Returns
   * false, with a message, when it is a folder.
   */
  async openNewFile(uri: Uri): Promise<boolean> {
    const stat = (await Result.await(vscode.workspace.fs.stat(uri))).unwrap();
    if (stat && (stat.type & FileType.Directory) === FileType.Directory) {
      vscode.window.showErrorMessage(`"${uri.fsPath}" is a folder`);
      return false;
    }
    this.openFile(stat ? uri : uri.with({ scheme: "untitled" }));
    return true;
  }

  async rename() {
    const uri = this.path.uri;
    const stat = await vscode.workspace.fs.stat(uri);
    const isDir = (stat.type & FileType.Directory) === FileType.Directory;
    const fileName = this.path.pop().getOrElse(() => {
      throw new Error("Can't rename an empty file name!");
    });
    const fileType = isDir ? "folder" : "file";
    const workspaceFolder = this.path
      .getWorkspaceFolder()
      .map((wsf) => wsf.uri);
    const relPath = workspaceFolder
      .chain((workspaceFolder) => new Path(uri).relativeTo(workspaceFolder))
      .getOr(fileName);
    const extension = OSPath.extname(relPath);
    const startSelection = relPath.length - fileName.length;
    const endSelection = startSelection + (fileName.length - extension.length);
    const result = await vscode.window.showInputBox({
      prompt: `Enter the new ${fileType} name`,
      value: relPath,
      valueSelection: [startSelection, endSelection],
    });
    this.file = Some(fileName);
    if (result !== undefined) {
      const newUri = workspaceFolder.match(
        (workspaceFolder) => Uri.joinPath(workspaceFolder, result),
        () => Uri.joinPath(this.path.uri, result),
      );
      if (await renameInVsCode(uri, newUri).then(undefined, () => false)) {
        this.file = Some(OSPath.basename(result));
      } else {
        vscode.window.showErrorMessage(
          `Failed to rename ${fileType} "${fileName}"`,
        );
      }
    }
  }

  /** Ask for a name and create a folder in the listed folder (like `+` in dired). */
  async newFolder() {
    const dir = this.folderPath();
    this.keepAlive = true;
    this.hide();
    const name = await vscode.window.showInputBox({
      prompt: `New folder in ${dir.fsPath}`,
      placeHolder: "Folder name (use / to create nested folders)",
      validateInput: (value) =>
        value.trim() === "" ? "Enter a folder name" : undefined,
    });
    this.path = dir;
    this.inActions = false;
    if (name !== undefined) {
      const created = await Result.await(
        vscode.workspace.fs.createDirectory(Uri.joinPath(dir.uri, name.trim())),
      );
      if (created.isOk()) {
        this.file = Some(name.trim().split(/[\\/]/)[0]);
      } else {
        vscode.window.showErrorMessage(`Failed to create folder "${name}"`);
      }
    }
    this.show();
    this.keepAlive = false;
    await this.update();
  }

  /** Ask for a name and open it as a new file in the listed folder. */
  async newFile() {
    const dir = this.folderPath();
    this.keepAlive = true;
    this.hide();
    const name = await vscode.window.showInputBox({
      prompt: `New file in ${dir.fsPath}`,
      placeHolder: "File name",
      validateInput: (value) =>
        value.trim() === "" ? "Enter a file name" : undefined,
    });
    if (
      name === undefined ||
      !(await this.openNewFile(Uri.joinPath(dir.uri, name.trim())))
    ) {
      this.path = dir;
      this.inActions = false;
      this.show();
      this.keepAlive = false;
      await this.update();
    }
  }

  /**
   * Change the permissions of the selected item (like `M` in dired). For a folder, first ask
   * whether to change only the folder, the folder and everything under it (`chmod -R`), or
   * items picked from inside the folder.
   */
  async changePermissions() {
    this.keepAlive = true;
    this.hide();
    try {
      // For a symbolic link, change the file or folder it points to.
      const target = await FS.promises.realpath(this.path.fsPath);
      const st = await FS.promises.stat(target);
      const targets = st.isDirectory()
        ? await this.choosePermissionTargets(target)
        : {
            paths: [target],
            recursive: false,
            hasFolder: false,
            description: OSPath.basename(target),
          };
      if (targets && targets.paths.length > 0) {
        await this.askAndChmod(targets);
      }
    } catch (error) {
      vscode.window.showErrorMessage(
        `Can't change permissions: ${errorMessage(error)}`,
      );
    }
    this.leaveActions();
    this.show();
    this.keepAlive = false;
    await this.update();
  }

  /** Ask which items of a folder to change. Returns undefined when cancelled. */
  async choosePermissionTargets(
    folder: string,
  ): Promise<PermissionTargets | undefined> {
    const name = OSPath.basename(folder);
    const only = `$(folder) Only the folder "${name}"`;
    const recursive = `$(list-tree) "${name}" and everything under it (chmod -R)`;
    const pick = `$(checklist) Choose items inside "${name}"…`;
    const scope = await vscode.window.showQuickPick([only, recursive, pick], {
      placeHolder: `Change the permissions of which items?`,
    });
    if (scope === only || scope === recursive) {
      return {
        paths: [folder],
        recursive: scope === recursive,
        hasFolder: true,
        description:
          scope === recursive ? `${name} and everything under it` : name,
      };
    }
    if (scope !== pick) {
      return undefined;
    }
    const entries = await FS.promises.readdir(folder, { withFileTypes: true });
    const records = entries
      .filter((e) => e.isDirectory() || e.isFile())
      .map((e): [string, FileType] => [
        e.name,
        e.isDirectory() ? FileType.Directory : FileType.File,
      ]);
    records.sort(fileRecordCompare);
    const details = new Map<string, EntryDetails>();
    await readAllDetails(
      folder,
      records.map(([n]) => n),
      (n, d) => details.set(n, d),
    );
    const items = records.map(([n, type]) => {
      const d = details.get(n);
      return {
        label: `${type === FileType.Directory ? "$(folder)" : "$(file)"} ${n}`,
        description:
          d && d.mode !== undefined
            ? `${modeString(d.mode)} ${octalString(d.mode)}`
            : undefined,
        name: n,
        isFolder: type === FileType.Directory,
      };
    });
    const chosen = await vscode.window.showQuickPick(items, {
      canPickMany: true,
      placeHolder: `Check the items in ${name} to change (Space to check, Enter to accept)`,
    });
    return (
      chosen && {
        paths: chosen.map((item) => OSPath.join(folder, item.name)),
        recursive: false,
        hasFolder: chosen.some((item) => item.isFolder),
        description:
          chosen.length === 1
            ? chosen[0].name
            : `${chosen.length} items in ${name}`,
      }
    );
  }

  /** Ask for a mode and apply it to the targets. */
  async askAndChmod({
    paths,
    recursive,
    hasFolder,
    description,
  }: PermissionTargets) {
    const st = await FS.promises.stat(paths[0]);
    const single = paths.length === 1 && !recursive;
    const now = single
      ? ` now ${modeString(st.mode)} (${octalString(st.mode)}).`
      : "";
    const input = await vscode.window.showInputBox({
      prompt:
        `Permissions of ${description}:${now} Enter octal (644) or symbolic (u+x,go-w).` +
        (single
          ? ""
          : " Use X (a+X) to set x only on folders and executables."),
      value: single ? octalString(st.mode) : "",
      validateInput: (value) => {
        const parsed = parseChmod(value, st.mode, st.isDirectory());
        if (typeof parsed === "string") {
          return parsed;
        }
        // Work out the mode from a folder that has `x`, to see if it would be lost.
        const folderMode = parseChmod(value, 0o040755, true);
        if (
          hasFolder &&
          typeof folderMode === "number" &&
          !(folderMode & 0o100)
        ) {
          return {
            message:
              "This removes x from folders, so they can no longer be opened." +
              " Use u=rwX,go=rX to set x only on folders and executables.",
            severity: InputBoxValidationSeverity.Warning,
          };
        }
        return undefined;
      },
    });
    if (input === undefined) {
      return;
    }
    if (recursive && !(await this.confirmChmod(paths[0], input.trim()))) {
      return;
    }
    const { changed, failed, unreadable } = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Window,
        title: `Changing permissions…`,
      },
      () => chmodAll(paths, input, recursive),
    );
    if (failed.length > 0 || unreadable.length > 0) {
      const problems: string[] = [];
      if (failed.length > 0) {
        problems.push(
          `${failed.length} could not be changed (first: ${failed[0]})`,
        );
      }
      if (unreadable.length > 0) {
        problems.push(
          `the contents of ${unreadable.length} folders could not be read` +
            ` (first: ${unreadable[0]})`,
        );
      }
      vscode.window.showErrorMessage(
        `Changed permissions of ${changed} items, but ${problems.join(", and ")}`,
      );
    } else if (!single) {
      vscode.window.showInformationMessage(
        `Changed permissions of ${changed} items`,
      );
    }
  }

  /** Tell how many items a `chmod -R` would change, and ask whether to do it. */
  private async confirmChmod(folder: string, mode: string): Promise<boolean> {
    const { folders, files, complete } = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: "Counting files…" },
      () => countTree(folder, 5000),
    );
    const text = (count: number, what: string) =>
      `${count.toLocaleString("en-US")} ${what}${count === 1 ? "" : "s"}`;
    const total = `${complete ? "" : "at least "}${text(folders + files, "item")}`;
    const change = `$(key) Change the permissions of ${total}`;
    const choice = await vscode.window.showQuickPick(
      ["$(close) Cancel", change],
      {
        title: `chmod -R ${mode} "${OSPath.basename(folder)}"`,
        placeHolder: `${text(folders, "folder")} and ${text(files, "file")}. This can't be undone.`,
      },
    );
    return choice === change;
  }

  /**
   * Add up the size of the selected folder in the background and show it next to the
   * folder. Stops when the browser is closed, another folder is listed, or the time limit
   * (`file-browser-plus.folderSizeTimeLimit`) passes.
   */
  async calculateFolderSize() {
    if (this.returnTo) {
      this.leaveActions();
      await this.update();
      await this.measureListed();
      return;
    }
    const name = this.path.pop().getOrElse(() => {
      throw new Error("Can't calculate the size of an empty folder name!");
    });
    this.inActions = false;
    this.file = Some(name);
    await this.measureFolder(name, () => this.update());
  }

  /** `calculateFolderSize()` for the item selected in the list. */
  async calculateSelectedSize() {
    if (this.inActions || this.updating || this.choosing) {
      return;
    }
    const item = this.current.activeItems[0];
    if (item?.action === Action.ParentFolder) {
      vscode.window.showInformationMessage(
        "Go to the parent folder and calculate the size of . there",
      );
      return;
    }
    if (item?.action === Action.CurrentFolder && canUseNodeFs(this.path.uri)) {
      await this.measureListed();
      return;
    }
    if (this.marked.size > 0 && canUseNodeFs(this.path.uri)) {
      await this.measureMarked();
      return;
    }
    if (!item || !(itemIsDir(item) || isDot(item))) {
      vscode.window.showInformationMessage(
        "Select a folder to calculate its size",
      );
      return;
    }
    if (!canUseNodeFs(this.path.uri)) {
      vscode.window.showInformationMessage(
        "Only the size of folders on a disk can be calculated",
      );
      return;
    }
    if (this.searching) {
      // List the folder that it is in, as sizes are not shown while searching.
      this.search = undefined;
      this.path.push(item.name);
      await this.calculateFolderSize();
    } else {
      await this.measureFolder(item.name);
    }
  }

  /**
   * Add up the size of `name` in the current folder. `list` lists the folder first. Resolves to
   * undefined when it was stopped.
   */
  private async measureFolder(
    name: string,
    list?: () => Promise<void>,
  ): Promise<FolderSize | undefined> {
    const parent = this.path.clone();
    const folder = parent.append(name).fsPath;
    const previous = this.sizingFolder;
    if (previous) {
      // Only one calculation runs at a time, so this one ends the previous one.
      this.folderSizes.delete(previous.path);
    }
    const job = ++this.sizeJob;
    this.sizingFolder = { path: folder, name, parent };
    this.folderSizes.set(folder, { text: "$(sync~spin) calculating size…" });
    if (list) {
      await list();
    } else {
      if (previous) {
        this.refreshFolderSize(previous.name, previous.path, previous.parent);
      }
      this.refreshFolderSize(name, folder, parent);
    }

    const limitSeconds = config<number>(ConfigItem.FolderSizeTimeLimit) ?? 10;
    const result = await folderSize(
      folder,
      limitSeconds * 1000,
      // The path is one level deeper while the actions of an item in `parent` are shown.
      () =>
        this.disposed ||
        this.sizeJob !== job ||
        !(this.path.equals(parent) || this.folderPath().equals(parent)),
    );
    if (this.disposed || this.sizeJob !== job) {
      return undefined;
    }
    this.sizingFolder = undefined;
    if (result.cancelled) {
      this.folderSizes.delete(folder);
    } else {
      this.rememberSizes(folder, result, limitSeconds);
    }
    this.refreshFolderSize(name, folder, parent);
    return result.cancelled ? undefined : result;
  }

  /**
   * Add up the size of the listed folder, one folder in it after another, showing the size of
   * each. Folders that are hidden from the list count too. The time limit is for each of them.
   */
  private async measureListed() {
    const parent = this.path.clone();
    const root = parent.fsPath;
    const previous = this.sizingFolder;
    if (previous) {
      this.folderSizes.delete(previous.path);
    }
    if (this.folderSizes.size > MAX_FOLDER_SIZES / 2) {
      this.folderSizes.clear();
    }
    const job = ++this.sizeJob;
    this.sizingFolder = { path: root, name: ".", parent };
    const isStopped = () =>
      this.disposed ||
      this.sizeJob !== job ||
      !(this.path.equals(parent) || this.folderPath().equals(parent));
    let lastTime = 0;
    const show = (shown?: ShownSize) => {
      if (shown) {
        this.folderSizes.set(root, shown);
      } else {
        this.folderSizes.delete(root);
      }
      // Not more often, as `refreshList()` could then undo a move of the selection.
      const done = !shown || "size" in shown;
      if (
        (done || Date.now() - lastTime > 700) &&
        this.listed?.equals(parent)
      ) {
        lastTime = Date.now();
        for (const item of this.items) {
          if (item.action === undefined || item.name === ".") {
            const path =
              item.name === "." ? root : OSPath.join(root, item.name);
            this.showFolderSize(item, path);
          }
        }
        if (done) {
          this.sortBySize();
        }
        updateDescriptions(this.items);
        this.refreshList();
      }
    };
    show({ text: "$(sync~spin) calculating size…" });

    const limitSeconds = config<number>(ConfigItem.FolderSizeTimeLimit) ?? 10;
    let total: FolderSize;
    let stoppedFolders = 0;
    try {
      const { folders, size } = await shallowSize(root);
      total = size;
      folders.sort((left, right) =>
        fileRecordCompare(
          [left, FileType.Directory],
          [right, FileType.Directory],
        ),
      );
      for (const [i, name] of folders.entries()) {
        const folder = OSPath.join(root, name);
        const result = await folderSize(folder, limitSeconds * 1000, isStopped);
        if (result.cancelled || isStopped()) {
          break;
        }
        this.rememberSizes(folder, result, limitSeconds);
        total.bytes += result.bytes;
        total.files += result.files;
        total.unreadable += result.unreadable;
        total.timedOut ||= result.timedOut;
        stoppedFolders += result.timedOut ? 1 : 0;
        show({
          text: `$(sync~spin) Σ ${sizeString(total.bytes)} so far (${i + 1} of ${folders.length} folders)`,
        });
      }
    } catch (error) {
      if (!isStopped()) {
        this.sizingFolder = undefined;
        show();
        vscode.window.showErrorMessage(
          `Can't calculate the size of "${root}": ${errorMessage(error)}`,
        );
        return;
      }
    }
    if (this.disposed || this.sizeJob !== job) {
      return;
    }
    this.sizingFolder = undefined;
    show(
      isStopped()
        ? undefined
        : {
            size: total!,
            note: `${stoppedFolders} folder${stoppedFolders === 1 ? "" : "s"} stopped after ${limitSeconds}s`,
          },
    );
  }

  /** Remember the size of a folder and of those below it, to show them there at once. */
  private rememberSizes(
    folder: string,
    size: FolderSize & { subfolders: SubfolderSize[] },
    limitSeconds: number,
  ) {
    const note = `stopped after ${limitSeconds}s`;
    const remember = (path: string, size: FolderSize) =>
      this.folderSizes.set(path, { size, note });
    remember(folder, size);
    // If there are too many, those that are nearer.
    const atDepth: number[] = [];
    for (const { depth } of size.subfolders) {
      atDepth[depth] = (atDepth[depth] ?? 0) + 1;
    }
    let free = MAX_FOLDER_SIZES - this.folderSizes.size;
    let maxDepth = 0;
    while (atDepth[maxDepth + 1] <= free) {
      free -= atDepth[++maxDepth];
    }
    for (const subfolder of size.subfolders) {
      if (subfolder.depth <= maxDepth) {
        remember(subfolder.path, subfolder);
      }
    }
  }

  /** Show the stored folder size on the item without listing the folder again. */
  refreshFolderSize(name: string, folder: string, parent: Path) {
    const item = this.items.find((i) => i.name === name);
    if (item && this.listed?.equals(parent)) {
      this.showFolderSize(item, folder);
      if (item.folderBytes !== undefined) {
        this.sortBySize();
      }
      updateDescriptions(this.items);
      this.refreshList();
    }
  }

  /** Put the stored size of the folder at `path` on its item, if there is one. */
  private showFolderSize(item: FileItem, path: string) {
    const size = this.folderSizes.get(path);
    item.extraDescription = shownText(size);
    item.folderBytes = size && "size" in size ? size.size.bytes : undefined;
  }

  /** Move folders to their place after their size became known. */
  private sortBySize() {
    if (sortOrder() === "size" && !this.searching) {
      sortItems(this.items);
      this.fixedList = undefined;
    }
  }

  /** Move to the trash. Where there is none, such as over SSH, ask before deleting for good. */
  private async deleteItems(
    items: { uri: Uri; what: string; recursive: boolean }[],
  ) {
    const left: typeof items = [];
    let reason = "";
    for (const item of items) {
      const { uri, recursive } = item;
      try {
        await vscode.workspace.fs.delete(uri, { recursive, useTrash: true });
      } catch (error) {
        left.push(item);
        reason ||= errorMessage(error);
      }
    }
    if (left.length > 0) {
      const what =
        left.length === 1 ? `the ${left[0].what}` : countItems(left.length);
      const them = left.length === 1 ? "it" : "them";
      const forever = `$(warning) Delete ${what} permanently`;
      const result = await vscode.window.showQuickPick(
        ["$(close) Cancel", forever],
        {
          title: `Can't move ${them} to the trash. Delete ${them} permanently? This can't be undone.`,
          placeHolder: reason,
        },
      );
      if (result !== forever) {
        return;
      }
    }
    for (const { uri, what, recursive } of left) {
      try {
        await vscode.workspace.fs.delete(uri, { recursive, useTrash: false });
      } catch (error) {
        vscode.window.showErrorMessage(
          `Failed to delete ${what}: ${errorMessage(error)}`,
        );
      }
    }
  }

  private askForFolder() {
    vscode.window.showInformationMessage(
      this.saving
        ? "That file exists already. Type another name, or go to another folder."
        : `Go to a folder and choose "${this.choosing?.verb} … here"`,
    );
  }

  /** Save the new file in the listed folder, asking for its name if none was typed. */
  private async save({ document, name }: Saving, typed: string) {
    let target = typed && this.typedPath(typed).uri;
    if (!target) {
      this.keepAlive = true;
      this.hide();
      const chosen = await askName(this.path.uri, name, false, true);
      this.show();
      this.keepAlive = false;
      if (chosen === undefined) {
        await this.update();
        return;
      }
      target = this.path.append(chosen).uri;
    } else if (await pathExists(target)) {
      this.askForFolder();
      return;
    }
    await this.dispose();
    try {
      await saveTo(document, target);
    } catch (error) {
      vscode.window.showErrorMessage(
        `Failed to save "${target.fsPath}": ${errorMessage(error)}`,
      );
    }
  }

  /** Remember the selected item, and list its folder to choose where it goes. */
  private async startTransfer(move: boolean) {
    const source = this.path.uri;
    const stat = (await this.path.stat()).unwrap();
    const name = this.path.pop().getOrElse(() => {
      throw new Error("Can't copy or move an empty file name!");
    });
    const isDirectory =
      !!stat && (stat.type & FileType.Directory) === FileType.Directory;
    this.transfer = { items: [{ source, name, isDirectory, move }], move };
    this.inActions = false;
    this.file = None;
    await this.update();
  }

  private async duplicate() {
    const source = this.path.uri;
    const stat = (await this.path.stat()).unwrap();
    const name = this.path.pop().getOrElse(() => {
      throw new Error("Can't duplicate an empty file name!");
    });
    const isDirectory =
      !!stat && (stat.type & FileType.Directory) === FileType.Directory;
    this.keepAlive = true;
    this.hide();
    this.file = Some((await duplicate({ source, name, isDirectory })) ?? name);
    this.inActions = false;
    this.show();
    this.keepAlive = false;
    await this.update();
  }

  /** Open a file at a line, or tell why not. */
  private async goToLine(file: string, position: vscode.Position) {
    const path = this.typedPath(file);
    const stat = await statIfExists(path.uri).catch(() => undefined);
    if (!stat || (stat.type & FileType.File) === 0) {
      vscode.window.showErrorMessage(`Can't find the file "${path.fsPath}"`);
      return;
    }
    this.openFile(path.uri, ViewColumn.Active, position);
  }

  private async revealInOS() {
    const uri = this.path.uri;
    await this.dispose();
    await vscode.commands.executeCommand("revealFileInOS", uri);
  }

  /** Copy or move into the listed folder. What fails can still go to another one. */
  private async finishTransfer({
    items,
    move,
  }: {
    items: Transfer[];
    move: boolean;
  }) {
    this.keepAlive = true;
    this.hide();
    const left: Transfer[] = [];
    let first: string | undefined;
    for (const [i, item] of items.entries()) {
      const name = await runTransfer(item, this.path.uri, items.length > 1);
      if (name === STOP) {
        left.push(...items.slice(i));
        break;
      } else if (name === undefined) {
        left.push(item);
      } else if (name !== SKIP) {
        first ??= name;
      }
    }
    this.transfer = left.length > 0 ? { items: left, move } : undefined;
    if (first !== undefined) {
      this.file = Some(first);
    }
    this.show();
    this.keepAlive = false;
    await this.update();
  }

  /** Open a file, or list a folder. */
  async goTo(path: Path) {
    const stat = (await path.stat()).unwrap();
    if (!stat) {
      vscode.window.showErrorMessage(`Can't find "${path.fsPath}"`);
    } else if ((stat.type & FileType.Directory) === FileType.Directory) {
      this.inActions = false;
      await this.stepIntoFolder(path);
    } else if (this.choosing) {
      this.chooseFile(path.uri);
    } else {
      this.openFile(path.uri);
    }
  }

  async showPlaces() {
    const selected = this.current.activeItems;
    this.keepAlive = true;
    this.hide();
    const path = await choosePlace(
      this.folderPath(),
      this.transfer !== undefined || this.saving !== undefined,
    );
    this.showAgain(selected);
    if (path) {
      await this.goTo(path);
    }
  }

  private async namePlace() {
    this.keepAlive = true;
    this.hide();
    await addPlace(this.path);
    this.leaveActions();
    this.show();
    this.keepAlive = false;
    await this.update();
  }

  private addToWorkspace() {
    const uri = this.path.uri;
    this.dispose();
    const count = vscode.workspace.workspaceFolders?.length ?? 0;
    if (!vscode.workspace.updateWorkspaceFolders(count, 0, { uri })) {
      vscode.window.showErrorMessage(
        `Failed to add "${uri.fsPath}" to the workspace`,
      );
    }
  }

  private async copyPath(relative = false) {
    const multiRoot = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
    const path = relative
      ? vscode.workspace.asRelativePath(this.path.uri, multiRoot)
      : this.path.fsPath;
    this.dispose();
    try {
      await vscode.env.clipboard.writeText(path);
    } catch (error) {
      vscode.window.showErrorMessage(
        `Can't copy the path: ${errorMessage(error)}`,
      );
      return;
    }
    vscode.window.showInformationMessage(`Copied to the clipboard: ${path}`);
  }

  /** Open a terminal in the selected folder, or in the folder of the selected file. */
  private async openTerminal() {
    const stat = (await this.path.stat()).unwrap();
    const isDir =
      !!stat && (stat.type & FileType.Directory) === FileType.Directory;
    const cwd = isDir ? this.path.uri : this.folderPath().uri;
    this.dispose();
    vscode.window.createTerminal({ cwd }).show();
  }

  async runAction(item: FileItem) {
    switch (item.action) {
      case Action.NewFolder: {
        await vscode.workspace.fs.createDirectory(this.path.uri);
        await this.update();
        break;
      }
      case Action.NewFile: {
        const name = item.typed ? this.current.value : item.name;
        if (name && name.length > 0) {
          const spec = splitLine(name);
          if (spec && !(await pathExists(this.typedPath(name).uri))) {
            // `a.ts:12`, as error messages give it.
            await this.goToLine(spec.file, spec.position);
            break;
          }
          const path = this.typedPath(name);
          let exists: boolean;
          try {
            exists = (await statIfExists(path.uri)) !== undefined;
          } catch (error) {
            // For example, VS Code asks to allow a server in its settings first.
            vscode.window.showErrorMessage(
              `Can't open "${path.fsPath}": ${errorMessage(error)}`,
            );
            break;
          }
          if (exists) {
            await this.goTo(path);
          } else {
            await this.openNewFile(path.uri);
          }
        } else {
          await this.newFile();
        }
        break;
      }
      case Action.NewFolderHere: {
        await this.newFolder();
        break;
      }
      case Action.ChangePermissions: {
        await this.changePermissions();
        break;
      }
      case Action.FolderSize: {
        await this.calculateFolderSize();
        break;
      }
      case Action.OpenFile: {
        const path = this.path.clone();
        if (item.name && item.name.length > 0) {
          path.push(item.name);
        }
        this.openFile(path.uri);
        break;
      }
      case Action.OpenFileBeside: {
        const path = this.path.clone();
        if (item.name && item.name.length > 0) {
          path.push(item.name);
        }
        this.openFile(path.uri, ViewColumn.Beside);
        break;
      }
      case Action.RenameFile: {
        this.keepAlive = true;
        this.hide();
        await this.rename();
        this.show();
        this.keepAlive = false;
        this.inActions = false;
        this.update();
        break;
      }
      case Action.DeleteFile: {
        this.keepAlive = true;
        this.hide();
        const uri = this.path.uri;
        const stat = await vscode.workspace.fs.stat(uri);
        const isDir = (stat.type & FileType.Directory) === FileType.Directory;
        const fileName = this.path.pop().getOrElse(() => {
          throw new Error("Can't delete an empty file name!");
        });
        const fileType = isDir ? "folder" : "file";
        const goAhead = `$(trash) Move the ${fileType} "${fileName}" to the trash`;
        const result = await vscode.window.showQuickPick(
          ["$(close) Cancel", goAhead],
          {},
        );
        if (result === goAhead) {
          await this.deleteItems([
            { uri, what: `${fileType} "${fileName}"`, recursive: isDir },
          ]);
        }
        this.show();
        this.keepAlive = false;
        this.inActions = false;
        this.update();
        break;
      }
      case Action.OpenFolder: {
        vscode.commands.executeCommand("vscode.openFolder", this.path.uri);
        break;
      }
      case Action.OpenFolderInNewWindow: {
        vscode.commands.executeCommand(
          "vscode.openFolder",
          this.path.uri,
          true,
        );
        break;
      }
      case Action.CopyTo:
      case Action.MoveTo: {
        await this.startTransfer(item.action === Action.MoveTo);
        break;
      }
      case Action.Duplicate: {
        await this.duplicate();
        break;
      }
      case Action.RevealInOS: {
        await this.revealInOS();
        break;
      }
      case Action.SaveHere: {
        if (this.saving) {
          await this.save(
            this.saving,
            item.typed ? this.current.value : item.name,
          );
        }
        break;
      }
      case Action.TransferHere: {
        if (this.transfer) {
          await this.finishTransfer(this.transfer);
        }
        break;
      }
      case Action.GoToLine: {
        const spec = splitLine(item.name);
        if (spec) {
          await this.goToLine(item.target ?? spec.file, spec.position);
        }
        break;
      }
      case Action.CompareWith: {
        const uri = this.path.uri;
        const name = this.path.pop().getOrElse(() => "");
        this.comparing = { uri, name };
        this.inActions = false;
        this.file = Some(name);
        await this.update();
        break;
      }
      case Action.OpenWith: {
        const uri = this.path.uri;
        await this.dispose();
        await vscode.commands.executeCommand("vscode.open", uri);
        await vscode.commands.executeCommand(
          "workbench.action.reopenWithEditor",
        );
        break;
      }
      case Action.CopyRelativePath: {
        await this.copyPath(true);
        break;
      }
      case Action.CancelTransfer: {
        if (this.saving) {
          this.dispose();
          break;
        }
        this.comparing = undefined;
        this.transfer = undefined;
        await this.update();
        break;
      }
      case Action.CurrentFolder: {
        this.file = Some(item.name);
        await this.update();
        break;
      }
      case Action.ParentFolder: {
        await this.stepOut();
        break;
      }
      case Action.AddPlace: {
        await this.namePlace();
        break;
      }
      case Action.GoToPlace: {
        await this.goTo(this.typedPath(item.name));
        break;
      }
      case Action.AddToWorkspace: {
        this.addToWorkspace();
        break;
      }
      case Action.CopyPath: {
        await this.copyPath();
        break;
      }
      case Action.OpenTerminal: {
        await this.openTerminal();
        break;
      }
      default:
        throw new Error(`Unhandled action ${item.action}`);
    }
  }
}

export function activate(context: vscode.ExtensionContext) {
  setContext(false);
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(() => (settings = undefined)),
  );
  trackRecent(context);

  const register = (name: string, callback: () => unknown) =>
    context.subscriptions.push(
      vscode.commands.registerCommand(`file-browser-plus.${name}`, callback),
    );

  let measuring = false;
  /** Resolves to false if it is running already, for another command. */
  const measure = async (again = false): Promise<boolean> => {
    if (measuring) {
      return false;
    }
    measuring = true;
    const changed = await loadCharWidths(context, again).catch((error) => {
      console.warn(`Can't measure the font: ${errorMessage(error)}`);
      return false;
    });
    measuring = false;
    if (changed) {
      active.ifSome((active) => active.realign());
    } else if (again) {
      vscode.window.showErrorMessage("Can't measure the font");
    }
    return true;
  };
  register("measureFont", () => measure(true));

  register("open", async () => {
    if (active.isSome()) {
      // Its key was pressed again. Without this, VS Code would run its own command for it.
      active.value.show();
      return;
    }
    const uri = activeUri();
    const workspaceFolder =
      vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
    let path = new Path(workspaceFolder?.uri || Uri.file(OS.homedir()));
    let file: Option<string> = None;
    if (uri && uri.scheme !== "untitled") {
      path = new Path(uri);
      file = path.pop();
    }
    // The first time, before the list is shown, as the tab for it could close the list.
    if (await measure()) {
      active = Some(new FileBrowser(path, file));
      setContext(true);
    }
  });
  register("rename", () =>
    active
      .chainNone(() => {
        const workspaceFolder =
          vscode.workspace.workspaceFolders &&
          vscode.workspace.workspaceFolders[0];
        const path = new Path(
          activeUri() || workspaceFolder?.uri || Uri.file(OS.homedir()),
        );
        active = Some(new FileBrowser(path, None));
        setContext(true);
        return active;
      })
      .ifSome((active) => active.rename()),
  );
  register("stepIn", () =>
    active.ifSome((active) => active.whenListed(() => active.stepIn())),
  );
  register("stepOut", () =>
    active.ifSome((active) => active.whenListed(() => active.stepOut())),
  );
  register("goBack", () =>
    active.ifSome((active) => active.whenListed(() => active.goBack())),
  );
  register("goForward", () =>
    active.ifSome((active) => active.whenListed(() => active.goForward())),
  );
  register("actions", () =>
    active.ifSome((active) => active.whenListed(() => active.actions())),
  );
  register("tabNext", () =>
    active.ifSome((active) =>
      active.whenListed(() => active.tabCompletion(true)),
    ),
  );
  register("tabPrev", () =>
    active.ifSome((active) =>
      active.whenListed(() => active.tabCompletion(false)),
    ),
  );
  register("openToSide", () =>
    active.ifSome((active) =>
      active.whenListed(() => active.openActiveToSide()),
    ),
  );
  register("searchSubfolders", () =>
    active.ifSome((active) => active.whenListed(() => active.toggleSearch())),
  );
  register("searchContents", () =>
    active.ifSome((active) => active.whenListed(() => active.toggleContents())),
  );
  register("changeDateFormat", () =>
    active.match(
      (active) => active.whenListed(() => active.changeDateFormat()),
      () => chooseDateFormat(),
    ),
  );
  register("calculateFolderSize", () =>
    active.ifSome((active) =>
      active.whenListed(() => active.calculateSelectedSize()),
    ),
  );
  register("toggleMark", () =>
    active.ifSome((active) => active.whenListed(() => active.toggleMark())),
  );
  register("changeSort", () =>
    active.ifSome((active) => active.whenListed(() => active.changeSort())),
  );
  register("toggleDotfiles", () =>
    active.ifSome((active) => active.whenListed(() => active.toggleDotfiles())),
  );
  register("togglePreview", () =>
    active.ifSome((active) => active.whenListed(() => active.togglePreview())),
  );
  register("saveNewFile", async () => {
    const document = vscode.window.activeTextEditor?.document;
    if (!document?.isUntitled) {
      vscode.window.showInformationMessage(
        "This is for new files that were never saved",
      );
      return;
    }
    // A new file can have a path already, as those opened from the list.
    const folder = OSPath.isAbsolute(document.uri.fsPath)
      ? Path.fromFilePath(OSPath.dirname(document.uri.fsPath))
      : new Path(
          vscode.workspace.workspaceFolders?.[0].uri ?? Uri.file(OS.homedir()),
        );
    if (await measure()) {
      active.ifSome((active) => active.dispose());
      active = Some(new FileBrowser(folder, None, savingOf(document)));
      setContext(true);
    }
  });
  register("goToPlace", async () => {
    if (active.isSome()) {
      const list = active.value;
      await list.whenListed(() => list.showPlaces());
      return;
    }
    const path = await choosePlace();
    if (path && (await measure())) {
      active = Some(new FileBrowser(path.parent(), None));
      setContext(true);
      await active.value.goTo(path);
    }
  });
  register("showKeys", () =>
    active.ifSome((active) => active.whenListed(() => active.showKeyList())),
  );
  register("closeKeys", closeKeyList);
  register("removeBookmark", removeSelectedPlace);
  register("newFolder", () =>
    active.ifSome((active) => active.whenListed(() => active.newFolder())),
  );
}

export function deactivate() {}
