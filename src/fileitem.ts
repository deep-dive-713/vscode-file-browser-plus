import {
  QuickPickItem,
  QuickInputButton,
  FileType,
  l10n,
  Position,
  ThemeColor,
  ThemeIcon,
  Uri,
} from "vscode";
import { Action } from "./action";
import { AlignedRow, alignColumns, restOfName } from "./columns";
import { dateFormatter } from "./dates";
import { config, ConfigItem } from "./config";
import { iconOf } from "./icons";
import { ownerName } from "./owners";
import { EntryDetails, isWindows, modeString, sizeString } from "./stat";

// On a Mac, Ctrl + Enter opens the context menu.
export const OPEN_TO_SIDE_KEY =
  process.platform === "darwin" ? "Cmd + Enter" : "Ctrl + Enter";

export const openToSideButton: QuickInputButton = {
  iconPath: new ThemeIcon("split-horizontal"),
  tooltip: l10n.t("Open to the side ({0})", OPEN_TO_SIDE_KEY),
};

/** For the mouse, as a click on an item opens it instead of selecting it. */
export const itemActionsButton: QuickInputButton = {
  iconPath: new ThemeIcon("ellipsis"),
  tooltip: l10n.t("Actions (Ctrl + A)"),
};

export const markButton: QuickInputButton = {
  iconPath: new ThemeIcon("check"),
  tooltip: l10n.t("Mark or unmark (Ctrl + M)"),
};

const MARKED_ICON = new ThemeIcon("check", new ThemeColor("charts.green"));

/** What to show of the size of a folder. */
export interface FolderSizeText {
  /** For the column of the sizes, empty while it is being calculated. */
  size: string;
  /** Shown after the other details: the number of files, or how far the calculation is. */
  note: string;
}

export class FileItem implements QuickPickItem {
  name: string;
  label: string;
  /** The label without the spaces that line up the columns. */
  plainLabel?: string;
  alwaysShow: boolean;
  detail?: string;
  description?: string;
  iconPath?: ThemeIcon;
  resourceUri?: Uri;
  fileType?: FileType;
  action?: Action;
  /** For an action on what was typed: run it on the text in the input when chosen. */
  typed?: boolean;
  /** For `Action.GoToLine`: the file to open. */
  target?: string;
  /** Where to open the file, for a line found in it. */
  position?: Position;
  buttons?: QuickInputButton[];
  details?: EntryDetails;
  /** Shown after the details when an ignore file matches, e.g. `(in .gitignore)`. */
  ignoredLabel?: string;
  /** For a folder whose size was or is being calculated. */
  folderSize?: FolderSizeText;
  /** For a folder whose size was calculated. */
  folderBytes?: number;

  /** The name is relative to `folder`. `line` is shown after it, if any. */
  constructor(record: [string, FileType], folder: Uri, line?: number) {
    const [name, fileType] = record;
    this.name = name;
    this.fileType = fileType;
    this.alwaysShow = config(ConfigItem.HideDotfiles)
      ? !name.startsWith(".")
      : true;
    const { prefix, iconPath, resourceUri } = iconOf(
      Uri.joinPath(folder, name),
      fileType,
    );
    this.plainLabel = prefix + name + (line === undefined ? "" : `:${line}`);
    this.label = this.plainLabel;
    this.iconPath = iconPath;
    this.resourceUri = resourceUri;
    this.buttons = itemIsDir(this)
      ? [markButton, itemActionsButton]
      : [openToSideButton, markButton, itemActionsButton];
  }
}

/** The `.` or `..` at the top of the list, for the folder at `uri`. */
export function dotItem(
  name: "." | "..",
  uri: Uri,
  size?: FolderSizeText,
): FileItem {
  const { prefix, iconPath, resourceUri } = iconOf(uri, FileType.Directory);
  const item: FileItem = {
    name,
    plainLabel: prefix + name,
    label: prefix + name,
    iconPath,
    resourceUri,
    action: name === "." ? Action.CurrentFolder : Action.ParentFolder,
    alwaysShow: false,
    buttons: [itemActionsButton],
    folderSize: size,
  };
  describeDot(item);
  return item;
}

export function isDot(item: FileItem): boolean {
  return (
    item.action === Action.CurrentFolder || item.action === Action.ParentFolder
  );
}

/** For a `.` or `..` that has no size to show in the columns. */
function describeDot(item: FileItem) {
  item.label = item.plainLabel ?? item.label;
  item.description =
    item.folderSize?.note ??
    (item.action === Action.CurrentFolder
      ? l10n.t("This folder")
      : l10n.t("Parent folder"));
}

/**
 * Show `text` after the name, for lists without columns. If the name is too long to be seen, VS
 * Code cuts it off, with all that follows, so show the rest of it in a second line.
 */
export function describe(item: FileItem, text: string) {
  const label = item.plainLabel ?? item.label;
  const rest = restOfName(label.replace(/^\$\([^)]*\) /, ""));
  if (rest === undefined) {
    item.label = label;
    item.description = text || NO_DESCRIPTION;
    item.detail = undefined;
  } else {
    item.label = label;
    item.description = NO_DESCRIPTION;
    item.detail = `…${rest}${text && "   "}${text}`;
  }
}

/**
 * Show the details in columns. A name that is too long for its column goes on in the second line,
 * the most that VS Code has for an item.
 */
function describeInColumns(
  item: FileItem,
  { padding, text, lines }: AlignedRow,
) {
  const label = item.plainLabel ?? item.label;
  const prefix = label.slice(0, label.length - item.name.length);
  item.label = (lines ? prefix + lines[0] : label) + padding;
  item.description = text || NO_DESCRIPTION;
  item.detail = lines?.[1];
  if (lines) {
    // VS Code would hide it if the typed text is where the name was cut.
    item.alwaysShow = true;
  }
}

/** Show a check instead of the icon, or the icon again. */
export function showMark(item: FileItem, marked: boolean, folder: Uri) {
  if (item.fileType === undefined) {
    return;
  }
  const icon = iconOf(Uri.joinPath(folder, item.name), item.fileType);
  if (icon.prefix) {
    const prefix = marked ? "$(check) " : icon.prefix;
    const change = (label: string) =>
      label.replace(/^\$\([^)]*\) /, () => prefix);
    item.label = change(item.label);
    item.plainLabel = item.plainLabel && change(item.plainLabel);
    return;
  }
  item.iconPath = marked ? MARKED_ICON : icon.iconPath;
  item.resourceUri = marked ? undefined : icon.resourceUri;
}

/** The columns of the description. */
function cells(item: FileItem, date: (time: number) => string): string[] {
  const d = item.details;
  const owned =
    d && ownersWanted() && d.uid !== undefined && d.gid !== undefined;
  const notes = [
    item.ignoredLabel,
    config(ConfigItem.ShowLinkTarget) &&
      d?.linkTarget !== undefined &&
      `→ ${d.linkTarget}`,
    item.folderSize?.note,
  ];
  return [
    !isWindows && config(ConfigItem.ShowPermissions) && d?.mode !== undefined
      ? modeString(d.mode)
      : "",
    owned ? ownerName("passwd", d.uid!) : "",
    owned ? ownerName("group", d.gid!) : "",
    item.folderSize?.size ||
      (config(ConfigItem.ShowSize) &&
      d &&
      !d.isDirectory &&
      d.size !== undefined
        ? sizeString(d.size)
        : ""),
    config(ConfigItem.ShowModified) && d?.modified !== undefined
      ? date(d.modified)
      : "",
    notes.filter((note) => note).join("  "),
  ];
}

const SIZE_COLUMN = 3;

/** Without a description, VS Code shows the whole path of an item that has a `resourceUri`. */
const NO_DESCRIPTION = " ";

/** Build the `description` of all items of a folder, with the details in columns. */
export function updateDescriptions(items: FileItem[]) {
  const hasColumns = (item: FileItem) =>
    item.action === undefined || (isDot(item) && !!item.folderSize?.size);
  const files = items.filter(hasColumns);
  const date = dateFormatter();
  const rows = files.map((item) => ({
    name: item.name,
    cells: cells(item, date),
  }));
  alignColumns(rows, SIZE_COLUMN).forEach((row, i) =>
    describeInColumns(files[i], row),
  );
  items
    .filter((item) => isDot(item) && !hasColumns(item))
    .forEach(describeDot);
}

/** Whether to show the owner and the group. Windows has no such ids. */
export function ownersWanted(): boolean {
  return !isWindows && !!config(ConfigItem.ShowOwner);
}

/** Whether any of the settings that need `readAllDetails` is on. */
export function detailsWanted(): boolean {
  return (
    (!isWindows && !!config(ConfigItem.ShowPermissions)) ||
    ownersWanted() ||
    !!config(ConfigItem.ShowSize) ||
    !!config(ConfigItem.ShowModified) ||
    sortOrder() !== "name" ||
    !!config(ConfigItem.ShowLinkTarget)
  );
}

/** The name without the folders that it has when subfolders are searched. */
function baseName(item: FileItem): string {
  return item.name.slice(item.name.lastIndexOf("/") + 1);
}

/**
 * The item that `Enter` should open for the typed text: one whose name starts with it, or else
 * contains it, ignoring case. Of those, one in `preferred` (by its name) wins, then the shortest
 * name, as in VS Code's own order, and then the shortest path.
 */
export function bestMatch(
  items: FileItem[],
  value: string,
  preferred: { has(name: string): boolean } = new Set<string>(),
): FileItem | undefined {
  const text = value.toLowerCase();
  const rank = (item: FileItem) => [
    preferred.has(item.name) ? 0 : 1,
    baseName(item).length,
    item.name.length,
  ];
  const isBefore = (left: number[], right: number[]) => {
    const i = left.findIndex((value, i) => value !== right[i]);
    return i >= 0 && left[i] < right[i];
  };
  const best = (matches: (name: string) => boolean) => {
    let found: { item: FileItem; rank: number[] } | undefined;
    for (const item of items) {
      if (matches(baseName(item).toLowerCase())) {
        const itemRank = rank(item);
        if (!found || isBefore(itemRank, found.rank)) {
          found = { item, rank: itemRank };
        }
      }
    }
    return found?.item;
  };
  return (
    best((name) => name.startsWith(text)) ?? best((name) => name.includes(text))
  );
}

export function itemIsDir(item: FileItem): boolean {
  if (item.fileType === undefined) {
    return false;
  }
  return (item.fileType & FileType.Directory) === FileType.Directory;
}

export const isDotfile = (name: string) => /(^|\/)\./.test(name);

/** Whether names that start with `.` are left out. Until the window is closed. */
let areDotfilesHidden = false;

export const dotfilesHidden = () => areDotfilesHidden;

export function toggleDotfiles() {
  areDotfilesHidden = !areDotfilesHidden;
}

const SORT_ORDERS = ["name", "modified", "size"] as const;
type SortOrder = (typeof SORT_ORDERS)[number];

/** The order that was chosen last in this window. */
let chosenOrder: SortOrder | undefined;

export function sortOrder(): SortOrder {
  const order = chosenOrder ?? config<SortOrder>(ConfigItem.SortBy);
  return order && SORT_ORDERS.includes(order) ? order : "name";
}

export function nextSortOrder() {
  chosenOrder =
    SORT_ORDERS[(SORT_ORDERS.indexOf(sortOrder()) + 1) % SORT_ORDERS.length];
}

/**
 * Sort by the chosen order. The newest or largest come first, files and folders mixed as in
 * `ls -lt`, and then those whose time or size is not known, such as folders whose size was not
 * calculated. Actions stay at the top.
 */
export function sortItems(items: FileItem[]) {
  const order = sortOrder();
  if (order === "name") {
    return;
  }
  const value = ({ details, folderBytes }: FileItem) =>
    (order === "modified"
      ? details?.modified
      : details?.isDirectory
        ? folderBytes
        : details?.size) ?? -1;
  items.sort((left, right) => {
    if (left.action !== undefined || right.action !== undefined) {
      return (
        Number(left.action === undefined) - Number(right.action === undefined)
      );
    }
    return (
      value(right) - value(left) ||
      fileRecordCompare(
        [left.name, left.fileType ?? FileType.Unknown],
        [right.name, right.fileType ?? FileType.Unknown],
      )
    );
  });
}

const collator = new Intl.Collator(undefined, { numeric: true });

export function fileRecordCompare(
  left: [string, FileType],
  right: [string, FileType],
): -1 | 0 | 1 {
  const [leftName, leftDir] = [
    left[0].toLowerCase(),
    (left[1] & FileType.Directory) === FileType.Directory,
  ];
  const [rightName, rightDir] = [
    right[0].toLowerCase(),
    (right[1] & FileType.Directory) === FileType.Directory,
  ];
  if (leftDir && !rightDir) {
    return -1;
  }
  if (rightDir && !leftDir) {
    return 1;
  }
  const order = collator.compare(leftName, rightName);
  return order < 0 ? -1 : order > 0 ? 1 : 0;
}
