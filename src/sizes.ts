import * as OSPath from "path";
import * as vscode from "vscode";
import { FileType, l10n } from "vscode";
import { config, ConfigItem } from "./config";
import { countFiles, countFilesSoFar, countUnreadable } from "./counts";
import { fileRecordCompare, FolderSizeText } from "./fileitem";
import { errorMessage } from "./files";
import { Path } from "./path";
import {
  FolderSize,
  folderSize,
  shallowSize,
  sizeString,
  SubfolderSize,
} from "./stat";

/** For example `Σ ≥ 1.2G` and `(3,456+ files, stopped after 10s)`. */
function sizeText(size: FolderSize, timeNote: string): FolderSizeText {
  const { bytes, files, unreadable, timedOut } = size;
  const notes = [timedOut ? countFilesSoFar(files) : countFiles(files)];
  if (unreadable > 0) {
    notes.push(countUnreadable(unreadable));
  }
  if (timedOut) {
    notes.push(timeNote);
  }
  const atLeast = timedOut || unreadable > 0 ? "≥ " : "";
  return {
    size: `Σ ${atLeast}${sizeString(bytes)}`,
    note: `(${notes.join(", ")})`,
  };
}

/** What is known of the size of a folder. */
type ShownSize =
  /** While it is being calculated. */
  | { text: string }
  /** `note` tells why it is not complete, if so. */
  | { size: FolderSize; note: string };

/** Only made for those that are shown, as formatting numbers is slow. */
function shownText(shown: ShownSize | undefined): FolderSizeText | undefined {
  return (
    shown &&
    ("size" in shown
      ? sizeText(shown.size, shown.note)
      : { size: "", note: shown.text })
  );
}

/** Of how many folders to remember the size. More would take too much memory. */
const MAX_FOLDER_SIZES = 100000;

/** The folder sizes calculated while the list is open, by the path of the folder. */
class FolderSizes {
  private sizes = new Map<string, ShownSize>();

  set(path: string, shown: ShownSize) {
    this.sizes.set(path, shown);
  }

  forget(path: string) {
    this.sizes.delete(path);
  }

  /** What to show for the folder at `path`, if anything. */
  text(path: string): FolderSizeText | undefined {
    return shownText(this.sizes.get(path));
  }

  /** Whether the size of the folder at `path` is known in full. */
  private isComplete(path: string): boolean {
    const shown = this.sizes.get(path);
    return !!shown && "size" in shown && !shown.size.timedOut;
  }

  /** The calculated size of the folder at `path`, if there is one. */
  bytes(path: string): number | undefined {
    const shown = this.sizes.get(path);
    return shown && "size" in shown ? shown.size.bytes : undefined;
  }

  /** Make room before a calculation that remembers many of them. */
  makeRoom() {
    if (this.sizes.size > MAX_FOLDER_SIZES / 2) {
      this.sizes.clear();
    }
  }

  /** Remember the size of a folder and of those below it, to show them there at once. */
  remember(
    folder: string,
    size: FolderSize & { subfolders: SubfolderSize[] },
    limitSeconds: number,
  ) {
    const note = l10n.t("stopped after {0}s", limitSeconds);
    const add = (path: string, size: FolderSize) =>
      this.sizes.set(path, { size, note });
    add(folder, size);
    // If there are too many, those that are nearer.
    const atDepth: number[] = [];
    for (const { depth } of size.subfolders) {
      atDepth[depth] = (atDepth[depth] ?? 0) + 1;
    }
    let free = MAX_FOLDER_SIZES - this.sizes.size;
    let maxDepth = 0;
    while (atDepth[maxDepth + 1] <= free) {
      free -= atDepth[++maxDepth];
    }
    for (const subfolder of size.subfolders) {
      // A part of the size doesn't replace all of it, calculated before.
      const isWorse = subfolder.timedOut && this.isComplete(subfolder.path);
      if (subfolder.depth <= maxDepth && !isWorse) {
        add(subfolder.path, subfolder);
      }
    }
  }
}

/** The list that shows the sizes. */
interface SizeList {
  /** Whether the list is open and shows `folder`, or the actions of an item in it. */
  isAt: (folder: Path) => boolean;
  /**
   * Show the sizes known now: that of `name` in `folder`, or without a name those of all in it,
   * its own and that of the folder above. `done` tells that they are final, so that the list can
   * be sorted by them.
   */
  show: (folder: Path, name: string | undefined, done: boolean) => void;
}

/**
 * Adds up folder sizes in the background, one calculation at a time: a new one ends the one
 * before. It also ends when the list is closed or shows another folder, or when the time limit
 * (`file-browser-plus.folderSizeTimeLimit`) passes.
 */
export class SizeCalculator {
  private sizes = new FolderSizes();
  /** What is being calculated. Without a name, all of `folder`. */
  private running?: { folder: Path; name?: string; path: string };

  constructor(private readonly list: SizeList) {}

  get isRunning(): boolean {
    return this.running !== undefined;
  }

  text(path: string): FolderSizeText | undefined {
    return this.sizes.text(path);
  }

  bytes(path: string): number | undefined {
    return this.sizes.bytes(path);
  }

  /** Start a calculation. Also returns the one that it ended, and whether it has to stop. */
  private start(folder: Path, name?: string) {
    const previous = this.running;
    if (previous) {
      this.sizes.forget(previous.path);
    }
    this.sizes.makeRoom();
    const path = name === undefined ? folder : folder.append(name);
    const job = { folder, name, path: path.fsPath };
    this.running = job;
    this.sizes.set(job.path, {
      text: `$(sync~spin) ${l10n.t("calculating size…")}`,
    });
    const isStopped = () => this.running !== job || !this.list.isAt(folder);
    const limitSeconds = config<number>(ConfigItem.FolderSizeTimeLimit) ?? 10;
    return { job, previous, isStopped, limitSeconds };
  }

  /**
   * Add up the size of `name` in `parent`, which can be `..`. `relist` lists the folder first.
   * Resolves to undefined when it was stopped.
   */
  async measure(
    parent: Path,
    name: string,
    relist?: () => Promise<void>,
  ): Promise<FolderSize | undefined> {
    const folder = parent.clone();
    const { job, previous, isStopped, limitSeconds } = this.start(folder, name);
    if (relist) {
      await relist();
    } else {
      if (previous) {
        this.list.show(previous.folder, previous.name, false);
      }
      this.list.show(folder, name, false);
    }
    const result = await folderSize(job.path, limitSeconds * 1000, isStopped);
    if (this.running !== job) {
      return undefined;
    }
    this.running = undefined;
    if (result.cancelled) {
      this.sizes.forget(job.path);
    } else {
      this.sizes.remember(job.path, result, limitSeconds);
    }
    // The folder above contains all that is listed, so those sizes are known now, too.
    this.list.show(folder, name === ".." ? undefined : name, !result.cancelled);
    return result.cancelled ? undefined : result;
  }

  /**
   * Add up the size of `listed`, one folder in it after another, showing the size of each.
   * Folders that are hidden from the list count too. The time limit is for each of them.
   */
  async measureAll(listed: Path) {
    const folder = listed.clone();
    const { job, isStopped, limitSeconds } = this.start(folder);
    const root = job.path;
    this.list.show(folder, undefined, false);
    let lastShown = Date.now();
    let stoppedFolders = 0;
    let total: FolderSize | undefined;
    let wasStopped = false;
    try {
      const { folders, size } = await shallowSize(root);
      folders.sort((left, right) =>
        fileRecordCompare(
          [left, FileType.Directory],
          [right, FileType.Directory],
        ),
      );
      for (const [i, name] of folders.entries()) {
        const path = OSPath.join(root, name);
        const result = await folderSize(path, limitSeconds * 1000, isStopped);
        if (result.cancelled || isStopped()) {
          wasStopped = true;
          break;
        }
        this.sizes.remember(path, result, limitSeconds);
        size.bytes += result.bytes;
        size.files += result.files;
        size.unreadable += result.unreadable;
        size.timedOut ||= result.timedOut;
        stoppedFolders += result.timedOut ? 1 : 0;
        this.sizes.set(root, {
          text: `$(sync~spin) ${l10n.t("Σ {0} so far ({1} of {2} folders)", sizeString(size.bytes), i + 1, folders.length)}`,
        });
        // Not more often, as that could undo a move of the selection.
        if (Date.now() - lastShown > 700) {
          lastShown = Date.now();
          this.list.show(folder, undefined, false);
        }
      }
      total = size;
    } catch (error) {
      if (!isStopped()) {
        vscode.window.showErrorMessage(
          l10n.t(
            'Can\'t calculate the size of "{0}": {1}',
            root,
            errorMessage(error),
          ),
        );
      }
    }
    if (this.running !== job) {
      return;
    }
    if (total && !wasStopped) {
      const note =
        stoppedFolders === 1
          ? l10n.t("1 folder stopped after {0}s", limitSeconds)
          : l10n.t(
              "{0} folders stopped after {1}s",
              stoppedFolders,
              limitSeconds,
            );
      this.sizes.set(root, { size: total, note });
    } else {
      this.sizes.forget(root);
    }
    this.running = undefined;
    this.list.show(folder, undefined, true);
  }
}
