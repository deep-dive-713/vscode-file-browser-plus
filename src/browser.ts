import * as OSPath from "path";
import * as vscode from "vscode";
import { FileType, l10n, QuickInputButton, Uri, ViewColumn } from "vscode";

import { Result, None, Option, Some } from "@bodil/opt";
import { action, Action } from "./action";
import {
  Choosing,
  choosingHelp,
  choosingHint,
  choosingTitle,
  hereLabel,
} from "./choosing";
import { config, ConfigItem } from "./config";
import { countItems } from "./counts";
import { chooseDateFormat } from "./dates";
import {
  bestMatch,
  describe,
  detailsWanted,
  dotfilesHidden,
  dotItem,
  FileItem,
  fileRecordCompare,
  isDot,
  isDotfile,
  itemActionsButton,
  itemIsDir,
  markButton,
  nextSortOrder,
  openToSideButton,
  ownersWanted,
  showMark,
  sortItems,
  sortOrder,
  toggleDotfiles,
  updateDescriptions,
} from "./fileitem";
import {
  deleteItems,
  errorMessage,
  isFile,
  isFolder,
  statIfExists,
} from "./files";
import { Rules } from "./filter";
import {
  findText,
  matchingPattern,
  matchItem,
  recentBelow,
  ripgrepOptions,
  searchLimits,
} from "./find";
import { chooseKey, keyHint, showKeys } from "./hint";
import {
  dotActions,
  fileActions,
  findable,
  folderActions,
} from "./itemactions";
import { ListButton, listButtons, listKeys } from "./keys";
import { choose } from "./keywords";
import { chooseMarkedAction, confirmDelete, MarkedAction } from "./marks";
import { lookUpOwner } from "./owners";
import { endsWithPathSeparator, isPartOfNetworkPath, Path } from "./path";
import { changePermissions, modeHint } from "./permissions";
import { addPlace, choosePlace, places } from "./places";
import { Preview, previewWanted, togglePreview } from "./preview";
import { listWithRipgrep, ripgrep } from "./ripgrep";
import { Saving, saveTo } from "./save";
import { ContentMatch, listBelow, parseQuery } from "./search";
import { SizeCalculator } from "./sizes";
import { canUseNodeFs, isWindows, readAllDetails, sizeString } from "./stat";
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
import { placeOf, splitLine, typedPath } from "./typed";
import {
  history,
  recordVisit,
  rememberClosed,
  Search,
  SearchKind,
} from "./visits";

/** The list that is open, if any. */
export let active: Option<FileBrowser> = None;

export function setContext(state: boolean) {
  vscode.commands.executeCommand("setContext", "inFileBrowserPlus", state);
}

/** Open the list. With `saving`, to choose where to save that new file. */
export function openList(
  path: Path,
  file: Option<string>,
  { saving, search }: { saving?: Saving; search?: Search } = {},
) {
  const list = new FileBrowser(path, file, saving, search);
  active = Some(list);
  setContext(true);
  return list;
}

/** In folders with more items, the list is not sent again for each typed character. */
const MANY_ITEMS = 1000;
/** At most this many lines are listed when searching in files. */
const MAX_MATCHES = 2000;

interface AutoCompletion {
  index: number;
  items: FileItem[];
}

export class FileBrowser {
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
  search?: SearchKind;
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
  private sizes = new SizeCalculator({
    isAt: (folder) =>
      !this.disposed &&
      // The path is one level deeper while the actions of an item in the folder are shown.
      (this.path.equals(folder) || this.folderPath().equals(folder)),
    show: (folder, name, done) => this.showSizes(folder, name, done),
  });

  /** With `saving`, the user chooses where to save that new file. `search` is done at once. */
  constructor(
    path: Path,
    file: Option<string>,
    readonly saving?: Saving,
    search?: Search,
  ) {
    this.path = path;
    this.file = file;
    this.pathHistory = { [this.path.id]: this.file };
    this.current = vscode.window.createQuickPick();
    // Long names go on there.
    this.current.matchOnDetail = true;
    this.current.buttons = listButtons;
    this.current.placeholder = l10n.t("Preparing the file list...");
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
    this.current.onDidChangeActive(([active]) => {
      if (this.lastRefresh && active === this.lastRefresh.active) {
        this.lastRefresh.earlier = [];
        this.lastRefresh.answered = true;
      }
      this.previewActive();
    });
    this.current.onDidTriggerButton(this.onDidTriggerButton.bind(this));
    this.current.onDidTriggerItemButton(this.onDidTriggerItemButton.bind(this));
    if (search) {
      this.search = search.kind;
      this.current.value = search.text;
    }
    this.update(search !== undefined).then(() => {
      this.ready = true;
      this.showHint();
    });
  }

  /** Resolves when the editor is as before a preview, unless `keepPreview` is true. */
  dispose(keepPreview = false): Promise<void> {
    if (!this.inActions && !this.disposed) {
      this.rememberSelection();
    }
    // Choosing where to save a file is another task than the one to come back to.
    if (!this.disposed && !this.saving) {
      rememberClosed(
        this.folderPath(),
        this.search && { kind: this.search, text: this.current.value },
      );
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

  /** Hide the list while `ask` runs, which shows an input box or another list. */
  private async whileHidden<T>(ask: () => Promise<T>): Promise<T> {
    this.keepAlive = true;
    this.hide();
    try {
      return await ask();
    } finally {
      if (!this.disposed) {
        this.show();
      }
      this.keepAlive = false;
    }
  }

  /** `whileHidden()`, with the same item selected afterwards. */
  private async askOver<T>(ask: () => Promise<T>): Promise<T> {
    const selected = this.current.activeItems;
    try {
      return await this.whileHidden(ask);
    } finally {
      if (!this.disposed) {
        this.select(selected);
      }
    }
  }

  /** VS Code selects the first item or none when it shows the list, unless it is sent anew. */
  private select(selected: readonly FileItem[]) {
    this.current.items = this.current.items.slice();
    this.current.activeItems = selected;
  }

  /** What the user chooses a folder (or the file to compare with) for, if anything. */
  get choosing(): Choosing | undefined {
    if (this.saving) {
      return { kind: "save", what: `"${this.saving.name}"` };
    }
    if (this.comparing) {
      return { kind: "compare", what: `"${this.comparing.name}"` };
    }
    return (
      this.transfer && {
        kind: this.transfer.move ? "move" : "copy",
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
      return keyHint(l10n.t("Enter: run"), l10n.t("←: back to the list"));
    }
    if (this.choosing) {
      return choosingHint(this.choosing);
    }
    const order =
      canUseNodeFs(this.path.uri) && !this.searching ? sortOrder() : "name";
    const states = [
      {
        names: l10n.t("Searching subfolders"),
        contents: l10n.t("Searching text in files"),
        none: "",
      }[this.search ?? "none"],
      {
        name: "",
        modified: l10n.t("Newest first"),
        size: l10n.t("Largest first"),
      }[order],
      this.markedHint(),
      previewWanted() ? l10n.t("Preview on") : "",
      dotfilesHidden() ? l10n.t("Dotfiles hidden") : "",
    ];
    return keyHint(
      ...states.filter((state) => state),
      l10n.t("Ctrl + H: show keys"),
    );
  }

  private markedHint(): string {
    const count = this.marked.size;
    if (count === 0) {
      return "";
    }
    return this.markedSize
      ? l10n.t(
          "{0} marked ({1}), Ctrl + A: actions on them",
          count,
          this.markedSize,
        )
      : l10n.t("{0} marked, Ctrl + A: actions on them", count);
  }

  /** Show the hint below the input, or inside it in versions of VS Code that can't. */
  private showHint() {
    const shown = showKeys(this.current, this.hint());
    if (this.ready) {
      const text = this.saving
        ? l10n.t("Type a file name to save in this folder")
        : this.search === "contents"
          ? l10n.t(
              "Type the text to find (add a pattern such as *.ts to look in those files only)",
            )
          : this.searching
            ? l10n.t(
                "Type a part of a path, a pattern such as *.ts, or end with / for folders only",
              )
            : l10n.t("Type a file name here to search or open a new file");
      this.current.placeholder = shown ? text : `${this.hint()} · ${text}`;
    }
  }

  async showKeyList() {
    if (this.inActions || this.updating) {
      return;
    }
    const key = await this.askOver(() => chooseKey(listKeys(this)));
    await key?.run();
  }

  private title(): string {
    const path = this.path.fsPath;
    if (this.inActions) {
      return path;
    }
    if (this.search === "contents") {
      return l10n.t("Text in files: {0} and subfolders", path);
    }
    if (this.searching) {
      return l10n.t("{0} and subfolders", path);
    }
    return this.choosing ? choosingTitle(this.choosing, path) : path;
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
    // Of files, these are the details. Of actions, the keywords.
    this.current.matchOnDescription = this.inActions;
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
          l10n.t(
            'Can\'t list "{0}": {1}',
            this.path.fsPath,
            errorMessage(error),
          ),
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
    const hint = this.inActions && canChmod ? await modeHint(path.fsPath) : "";
    if (isStale()) {
      return;
    }
    if (this.inActions && isFile(stat)) {
      this.items = findable(fileActions(path, hint));
      this.current.items = this.items;
    } else if (this.inActions && isFolder(stat)) {
      const actions = folderActions(path, hint);
      this.items = findable(
        this.returnTo ? dotActions(actions, this.returnTo.name) : actions,
      );
      this.current.items = this.items;
    } else if (isFolder(stat)) {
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
        action(
          `$(new-folder) ${l10n.t("Create this folder")}`,
          Action.NewFolder,
        ),
      ];
      this.current.items = this.items;
    }
  }

  private async loadFolder(path: Path, isStale: () => boolean) {
    const records = await vscode.workspace.fs.readDirectory(path.uri);
    records.sort(fileRecordCompare);
    let items = records
      .filter(([name]) => !(dotfilesHidden() && isDotfile(name)))
      .map((entry) => {
        const item = new FileItem(entry, path.uri);
        this.showFolderSize(item, path);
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
    this.keepMarks(items, path);
    if (this.choosing) {
      const run = this.saving ? Action.SaveHere : Action.TransferHere;
      items.unshift(
        ...(this.comparing
          ? []
          : [action(`$(check) ${hereLabel(this.choosing)}`, run)]),
        action(`$(close) ${l10n.t("Cancel")}`, Action.CancelTransfer),
      );
    }
    if (!this.comparing && !this.saving && !this.transfer) {
      const size = this.sizes.text(path.fsPath);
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
        dotItem("..", path.parent().uri, this.sizes.text(path.parent().fsPath)),
      );
    }
    // With `.` and `..`, whose sizes are in the columns too.
    updateDescriptions(items);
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

  /** Take the name of the selected item off the path. */
  private popName(): string {
    return this.path.pop().getOrElse(() => {
      throw new Error(l10n.t("There is no file or folder above this one"));
    });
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
        active &&
        this.current.items.find(
          (item) =>
            item.name === active.name &&
            item.action === active.action &&
            // Several actions have no name.
            (item.name !== "" || item.label === active.label),
        );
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
    const limits = searchLimits(maxItems);
    const recent = recentBelow(path);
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
        ([name]) => !(dotfilesHidden() && isDotfile(name)),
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
          ripgrepOptions([]),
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
    const walk = listing
      .finally(() => clearTimeout(timer))
      .then((end) => {
        if (isStale()) {
          return;
        }
        this.walking = false;
        this.current.busy = false;
        if (end === "maxItems") {
          this.current.title = l10n.t(
            "{0} (only the first {1} items)",
            this.title(),
            maxItems,
          );
        } else if (end === "timeLimit") {
          this.current.title = l10n.t(
            "{0} (incomplete: stopped after {1}s)",
            this.title(),
            seconds,
          );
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
    const limits = searchLimits(MAX_MATCHES);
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
    this.current.busy = true;
    this.current.title = this.title();
    const timer = setInterval(publish, 300);
    const end = await findText(
      path,
      text,
      globs,
      limits,
      onMatches,
      isStale,
    ).finally(() => clearInterval(timer));
    if (isStale()) {
      return;
    }
    sent = -1;
    publish();
    this.current.busy = false;
    const seconds = limits.timeLimitMs / 1000;
    const title = this.title();
    this.current.title =
      end === "maxItems"
        ? l10n.t("{0} (only the first {1} lines)", title, MAX_MATCHES)
        : end === "timeLimit"
          ? l10n.t("{0} (incomplete: stopped after {1}s)", title, seconds)
          : found.length === 0
            ? l10n.t("{0} (not found)", title)
            : title;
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
        l10n.t("Only files on a disk can be sorted"),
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
    await this.askOver(async () => {
      try {
        await chooseDateFormat();
      } finally {
        if (this.items.some((item) => item.details)) {
          updateDescriptions(this.items);
        }
      }
    });
  }

  /** Show or hide the names that start with `.`, keeping the typed text. */
  async toggleDotfiles() {
    if (this.inActions || this.updating) {
      return;
    }
    toggleDotfiles();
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
      placeOf(value, this.items) !== undefined;
    const folder =
      jump && !isPartOfNetworkPath(value)
        ? endsWithPathSeparator(value).value
        : undefined;
    if (folder === "..") {
      this.stepOut();
    } else if (folder !== undefined) {
      const place = placeOf(value, this.items);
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
      const recent = recentBelow(this.path);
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

  /** The path meant by the typed text. */
  private typedPath(value: string): Path {
    return typedPath(value, this.path, this.items);
  }

  /**
   * `items`, followed by matching places, "open as new file" and "create a new folder" when the
   * typed text is not the name of an item.
   */
  private itemsFor(value: string): FileItem[] {
    if (this.search === "names") {
      return matchingPattern(this.items, value) ?? this.items;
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
        ? l10n.t("Save here under this name")
        : l10n.t("Open as new file"),
      alwaysShow: true,
      action: this.saving ? Action.SaveHere : Action.NewFile,
    };
    const newFolderItem = {
      label: `$(new-folder) ${value}`,
      name: value,
      description: l10n.t("Create a new folder"),
      alwaysShow: true,
      action: Action.NewTypedFolder,
    };
    // `a.ts:12` means a line in a file.
    const canBeFolder = !this.choosing && !splitLine(value);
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
      ...(canBeFolder ? [newFolderItem] : []),
    ];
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
        description: l10n.t("Go to line {0}", spec.position.line + 1),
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
        label: `$(new-file) ${
          this.saving
            ? l10n.t("Save under the typed name")
            : l10n.t("Open the typed name as a new file (or name:line)")
        }`,
        name: "",
        typed: true,
        alwaysShow: true,
        action: this.saving ? Action.SaveHere : Action.NewFile,
      };
      const typedFolderItem = {
        label: `$(new-folder) ${l10n.t("Create a new folder with the typed name")}`,
        name: "",
        typed: true,
        alwaysShow: true,
        action: Action.NewTypedFolder,
      };
      const extra = this.transfer || this.comparing ? [] : [typedItem];
      const extraFolder = this.choosing ? [] : [typedFolderItem];
      this.fixedList = {
        items: this.items,
        shown: [...this.items, ...placeItems, ...extra, ...extraFolder],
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
   * then it is the one selected by `refreshList()`. When that runs again before VS Code answers,
   * the items selected the times before are also reported late.
   */
  private selectedItem(): FileItem | undefined {
    const active: FileItem | undefined = this.current.activeItems[0];
    const last = this.lastRefresh;
    if (!last) {
      return active;
    }
    const isFirst = active === this.current.items[0];
    const late =
      (isFirst && Date.now() - last.time < 500) ||
      (this.isUnanswered(last) && (isFirst || last.earlier.includes(active)));
    return late ? last.active : active;
  }

  /**
   * Whether VS Code has yet to report the item selected by `refreshList()`. A slow computer or
   * connection takes its time. After some seconds, there will be no answer.
   */
  private isUnanswered(last: { answered: boolean; time: number }) {
    return !last.answered && Date.now() - last.time < 5000;
  }

  /**
   * When `refreshList()` ran last, what was selected then, and what was selected the times before
   * without an answer of VS Code yet.
   */
  private lastRefresh?: {
    active?: FileItem;
    earlier: (FileItem | undefined)[];
    answered: boolean;
    time: number;
  };

  /** Show changed descriptions, keeping the typed text, the selected item and the scrolling. */
  private refreshList(active = this.selectedItem()) {
    if (!this.listed || this.updating) {
      return;
    }
    const last = this.lastRefresh;
    const earlier =
      last && this.isUnanswered(last)
        ? [...last.earlier, last.active].filter((item) => item !== active)
        : [];
    this.lastRefresh = { active, earlier, answered: false, time: Date.now() };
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
    (button as ListButton).run(this);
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
        if (itemIsDir(item)) {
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
    recordVisit(here, this.historyStep);
    this.historyStep = false;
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
        l10n.t("Items can be marked in a folder, not while searching"),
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
    let deleted = false;
    const chosen = await this.askOver(async () => {
      const chosen = await chooseMarkedAction(
        names,
        canUseNodeFs(this.path.uri),
      );
      if (chosen === MarkedAction.Delete && (await confirmDelete(names))) {
        deleted = true;
        await deleteItems(
          items.map((item) => ({
            uri: this.path.append(item.name).uri,
            name: item.name,
            recursive: itemIsDir(item),
          })),
        );
      }
      return chosen;
    });
    if (deleted) {
      await this.update();
      return;
    }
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
    this.markedSize = l10n.t("calculating…");
    this.showHint();
    let total = 0;
    let atLeast = false;
    for (const item of items) {
      if (itemIsDir(item)) {
        const result = await this.sizes.measure(this.path, item.name);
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
    const item = this.current.activeItems[0];
    if (item?.action === Action.GoToPlace) {
      return;
    }
    // Without a name there is nothing to act on but the listed folder itself, as with `.`.
    const name =
      (item?.typed ? this.current.value : (item?.target ?? item?.name)) || ".";
    if (name === "." || name === "..") {
      this.returnTo = { path: this.path.clone(), name };
    }
    if (name !== ".") {
      this.path.push(name);
    }
    this.search = undefined;
    this.inActions = true;
    this.file = None;
    await this.update();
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
      } else if (itemIsDir(item)) {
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
        l10n.t("Choose another file to compare with"),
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
          l10n.t('Can\'t open "{0}": {1}', uri.fsPath, errorMessage(error)),
        ),
      );
  }

  /**
   * Open `uri` as a new, unsaved file, or the file itself when it already exists. Returns
   * false, with a message, when it is a folder.
   */
  async openNewFile(uri: Uri): Promise<boolean> {
    const stat = (await Result.await(vscode.workspace.fs.stat(uri))).unwrap();
    if (isFolder(stat)) {
      vscode.window.showErrorMessage(l10n.t('"{0}" is a folder', uri.fsPath));
      return false;
    }
    this.openFile(stat ? uri : uri.with({ scheme: "untitled" }));
    return true;
  }

  async rename() {
    const uri = this.path.uri;
    const stat = await vscode.workspace.fs.stat(uri);
    const isDir = isFolder(stat);
    const fileName = this.popName();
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
      prompt: isDir
        ? l10n.t("Enter the new folder name")
        : l10n.t("Enter the new file name"),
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
          isDir
            ? l10n.t('Failed to rename folder "{0}"', fileName)
            : l10n.t('Failed to rename file "{0}"', fileName),
        );
      }
    }
  }

  /** Ask for a name and create a folder in the listed folder (like `+` in dired). */
  async newFolder() {
    const dir = this.folderPath();
    await this.whileHidden(async () => {
      const name = await vscode.window.showInputBox({
        prompt: l10n.t("New folder in {0}", dir.fsPath),
        placeHolder: l10n.t("Folder name (use / to create nested folders)"),
        validateInput: (value) =>
          value.trim() === "" ? l10n.t("Enter a folder name") : undefined,
      });
      this.path = dir;
      this.inActions = false;
      if (name !== undefined) {
        const created = await Result.await(
          vscode.workspace.fs.createDirectory(
            Uri.joinPath(dir.uri, name.trim()),
          ),
        );
        if (created.isOk()) {
          this.file = Some(name.trim().split(/[\\/]/)[0]);
        } else {
          vscode.window.showErrorMessage(
            l10n.t('Failed to create folder "{0}"', name),
          );
        }
      }
    });
    await this.update();
  }

  /** Create the folder that was typed, and select it in the folder that it is in. */
  private async newTypedFolder(typed: string) {
    const name = typed.trim();
    if (!name) {
      await this.newFolder();
      return;
    }
    const path = this.typedPath(name);
    try {
      if (await statIfExists(path.uri)) {
        await this.goTo(path);
        return;
      }
      await vscode.workspace.fs.createDirectory(path.uri);
    } catch (error) {
      vscode.window.showErrorMessage(
        `${l10n.t('Failed to create folder "{0}"', name)}: ${errorMessage(error)}`,
      );
      return;
    }
    const folder = path.parent();
    if (!folder.equals(this.path)) {
      this.rememberSelection();
      this.path = folder;
    }
    this.file = Some(OSPath.posix.basename(path.uri.path));
    await this.update();
  }

  /** Ask for a name and open it as a new file in the listed folder. */
  async newFile() {
    const dir = this.folderPath();
    const isOpen = await this.whileHidden(async () => {
      const name = await vscode.window.showInputBox({
        prompt: l10n.t("New file in {0}", dir.fsPath),
        placeHolder: l10n.t("File name"),
        validateInput: (value) =>
          value.trim() === "" ? l10n.t("Enter a file name") : undefined,
      });
      return (
        name !== undefined &&
        (await this.openNewFile(Uri.joinPath(dir.uri, name.trim())))
      );
    });
    if (!isOpen) {
      this.path = dir;
      this.inActions = false;
      await this.update();
    }
  }

  async changePermissions() {
    await this.whileHidden(() => changePermissions(this.path.fsPath));
    this.leaveActions();
    await this.update();
  }

  /**
   * Add up the size of the selected folder in the background and show it next to the
   * folder. For `.`, also that of each folder in it. Stops when the browser is closed, another
   * folder is listed, or the time limit (`file-browser-plus.folderSizeTimeLimit`) passes.
   */
  async calculateFolderSize() {
    if (this.returnTo) {
      const { name } = this.returnTo;
      this.leaveActions();
      await this.update();
      await this.measureDot(name);
      return;
    }
    const name = this.popName();
    this.inActions = false;
    this.file = Some(name);
    await this.sizes.measure(this.path, name, () => this.update());
  }

  /** For `..` only its total, as the folders in it are not listed here. */
  private async measureDot(name: string) {
    if (name === "..") {
      await this.sizes.measure(this.path, name);
    } else {
      await this.sizes.measureAll(this.path);
    }
  }

  /** `calculateFolderSize()` for the item selected in the list. */
  async calculateSelectedSize() {
    if (this.inActions || this.updating || this.choosing) {
      return;
    }
    const item = this.current.activeItems[0];
    if (item && isDot(item) && canUseNodeFs(this.path.uri)) {
      await this.measureDot(item.name);
      return;
    }
    if (this.marked.size > 0 && canUseNodeFs(this.path.uri)) {
      await this.measureMarked();
      return;
    }
    if (!item || !(itemIsDir(item) || isDot(item))) {
      vscode.window.showInformationMessage(
        l10n.t("Select a folder to calculate its size"),
      );
      return;
    }
    if (!canUseNodeFs(this.path.uri)) {
      vscode.window.showInformationMessage(
        l10n.t("Only the size of folders on a disk can be calculated"),
      );
      return;
    }
    if (this.searching) {
      // List the folder that it is in, as sizes are not shown while searching.
      this.search = undefined;
      this.path.push(item.name);
      await this.calculateFolderSize();
    } else {
      await this.sizes.measure(this.path, item.name);
    }
  }

  /** Show the sizes known now of `name` in `folder`, or of all in it, of itself and above it. */
  private showSizes(folder: Path, name: string | undefined, done: boolean) {
    const items = this.items.filter((item) =>
      name === undefined
        ? item.action === undefined || isDot(item)
        : item.name === name,
    );
    if (this.disposed || items.length === 0 || !this.listed?.equals(folder)) {
      return;
    }
    for (const item of items) {
      this.showFolderSize(item, folder);
    }
    if (done) {
      this.sortBySize();
    }
    updateDescriptions(this.items);
    this.refreshList();
  }

  /** Put the size known of a folder in `parent` on its item, if there is one. */
  private showFolderSize(item: FileItem, parent: Path) {
    const path =
      item.name === "." ? parent.fsPath : OSPath.join(parent.fsPath, item.name);
    item.folderSize = this.sizes.text(path);
    item.folderBytes = this.sizes.bytes(path);
  }

  /** Move folders to their place after their size became known. */
  private sortBySize() {
    if (sortOrder() === "size" && !this.searching) {
      sortItems(this.items);
      this.fixedList = undefined;
    }
  }

  /** Ask whether to delete the selected item, and do it. */
  private async deleteSelected() {
    const uri = this.path.uri;
    await this.whileHidden(async () => {
      const recursive = isFolder(await vscode.workspace.fs.stat(uri));
      const name = this.popName();
      const toTrash = recursive
        ? l10n.t('Move the folder "{0}" to the trash', name)
        : l10n.t('Move the file "{0}" to the trash', name);
      const goAhead = `$(trash) ${toTrash}`;
      const result = await choose(
        [
          [`$(close) ${l10n.t("Cancel")}`, "cancel"],
          [goAhead, "trash"],
        ],
        {},
      );
      if (result === goAhead) {
        await deleteItems([{ uri, name, recursive }]);
      }
    });
    this.inActions = false;
    await this.update();
  }

  private askForFolder() {
    if (this.choosing) {
      vscode.window.showInformationMessage(choosingHelp(this.choosing));
    }
  }

  /** Save the new file in the listed folder, asking for its name if none was typed. */
  private async save({ document, name }: Saving, typed: string) {
    let target = typed && this.typedPath(typed).uri;
    if (!target) {
      const chosen = await this.whileHidden(() =>
        askName(this.path.uri, name, false, true),
      );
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
        l10n.t('Failed to save "{0}": {1}', target.fsPath, errorMessage(error)),
      );
    }
  }

  /** Remember the selected item, and list its folder to choose where it goes. */
  private async startTransfer(move: boolean) {
    const source = this.path.uri;
    const stat = (await this.path.stat()).unwrap();
    const name = this.popName();
    const isDirectory = isFolder(stat);
    this.transfer = { items: [{ source, name, isDirectory, move }], move };
    this.inActions = false;
    this.file = None;
    await this.update();
  }

  private async duplicate() {
    const source = this.path.uri;
    const stat = (await this.path.stat()).unwrap();
    const name = this.popName();
    const isDirectory = isFolder(stat);
    const copy = await this.whileHidden(() =>
      duplicate({ source, name, isDirectory }),
    );
    this.file = Some(copy ?? name);
    this.inActions = false;
    await this.update();
  }

  /** Open a file at a line, or tell why not. */
  private async goToLine(file: string, position: vscode.Position) {
    const path = this.typedPath(file);
    const stat = await statIfExists(path.uri).catch(() => undefined);
    if (!isFile(stat)) {
      vscode.window.showErrorMessage(
        l10n.t('Can\'t find the file "{0}"', path.fsPath),
      );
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
    const left: Transfer[] = [];
    let first: string | undefined;
    await this.whileHidden(async () => {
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
    });
    this.transfer = left.length > 0 ? { items: left, move } : undefined;
    if (first !== undefined) {
      this.file = Some(first);
    }
    await this.update();
  }

  /** Open a file, or list a folder. */
  async goTo(path: Path) {
    const stat = (await path.stat()).unwrap();
    if (!stat) {
      vscode.window.showErrorMessage(l10n.t('Can\'t find "{0}"', path.fsPath));
    } else if (isFolder(stat)) {
      this.inActions = false;
      await this.stepIntoFolder(path);
    } else if (this.choosing) {
      this.chooseFile(path.uri);
    } else {
      this.openFile(path.uri);
    }
  }

  async showPlaces() {
    const path = await this.askOver(() =>
      choosePlace(
        this.folderPath(),
        this.transfer !== undefined || this.saving !== undefined,
      ),
    );
    if (path) {
      await this.goTo(path);
    }
  }

  private async namePlace() {
    await this.whileHidden(() => addPlace(this.path));
    this.leaveActions();
    await this.update();
  }

  private addToWorkspace() {
    const uri = this.path.uri;
    this.dispose();
    const count = vscode.workspace.workspaceFolders?.length ?? 0;
    if (!vscode.workspace.updateWorkspaceFolders(count, 0, { uri })) {
      vscode.window.showErrorMessage(
        l10n.t('Failed to add "{0}" to the workspace', uri.fsPath),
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
        l10n.t("Can't copy the path: {0}", errorMessage(error)),
      );
      return;
    }
    vscode.window.showInformationMessage(
      l10n.t("Copied to the clipboard: {0}", path),
    );
  }

  /** Open a terminal in the selected folder, or in the folder of the selected file. */
  private async openTerminal() {
    const stat = (await this.path.stat()).unwrap();
    const isDir = isFolder(stat);
    const cwd = isDir ? this.path.uri : this.folderPath().uri;
    this.dispose();
    vscode.window.createTerminal({ cwd }).show();
  }

  /** Run the action of `item`, and tell when it fails. */
  async runAction(item: FileItem) {
    try {
      await this.run(item);
    } catch (error) {
      vscode.window.showErrorMessage(errorMessage(error));
    }
  }

  private async run(item: FileItem) {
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
              l10n.t(
                'Can\'t open "{0}": {1}',
                path.fsPath,
                errorMessage(error),
              ),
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
      case Action.NewTypedFolder: {
        await this.newTypedFolder(item.typed ? this.current.value : item.name);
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
        await this.whileHidden(() => this.rename());
        this.inActions = false;
        await this.update();
        break;
      }
      case Action.DeleteFile: {
        await this.deleteSelected();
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
