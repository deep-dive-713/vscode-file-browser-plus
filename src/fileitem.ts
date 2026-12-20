import { QuickPickItem, QuickInputButton, FileType, ThemeIcon } from "vscode";
import { Action } from "./action";
import { alignColumns } from "./columns";
import { config, ConfigItem } from "./extension";
import { ownerName } from "./owners";
import { EntryDetails, isWindows, modeString, sizeString } from "./stat";

export const openToSideButton: QuickInputButton = {
    iconPath: new ThemeIcon("split-horizontal"),
    tooltip: "Open to the side",
};

/** For the mouse, as a click on an item opens it instead of selecting it. */
export const itemActionsButton: QuickInputButton = {
    iconPath: new ThemeIcon("ellipsis"),
    tooltip: "Actions (Ctrl+A)",
};

export class FileItem implements QuickPickItem {
    name: string;
    label: string;
    alwaysShow: boolean;
    detail?: string;
    description?: string;
    fileType?: FileType;
    action?: Action;
    buttons?: QuickInputButton[];
    details?: EntryDetails;
    /** Shown after the details when an ignore file matches, e.g. `(in .gitignore)`. */
    ignoredLabel?: string;
    /** Shown after the other details, e.g. a computed folder size. */
    extraDescription?: string;

    constructor(record: [string, FileType]) {
        const [name, fileType] = record;
        this.name = name;
        this.fileType = fileType;
        this.alwaysShow = config(ConfigItem.HideDotfiles) ? !name.startsWith(".") : true;
        switch (this.fileType) {
            case FileType.Directory:
                this.label = `$(folder) ${name}`;
                this.buttons = [itemActionsButton];
                break;
            case FileType.Directory | FileType.SymbolicLink:
                this.label = `$(file-symlink-directory) ${name}`;
                this.buttons = [itemActionsButton];
                break;
            case FileType.File | FileType.SymbolicLink:
                this.label = `$(file-symlink-file) ${name}`;
                this.buttons = [openToSideButton, itemActionsButton];
                break;
            default:
                this.label = `$(file) ${name}`;
                this.buttons = [openToSideButton, itemActionsButton];
                break;
        }
    }
}

/** The columns of the description. */
function cells(item: FileItem): string[] {
    const d = item.details;
    const owned = d && ownersWanted() && d.uid !== undefined && d.gid !== undefined;
    const notes = [
        item.ignoredLabel,
        config(ConfigItem.ShowLinkTarget) && d?.linkTarget !== undefined && `→ ${d.linkTarget}`,
        item.extraDescription,
    ];
    return [
        !isWindows && config(ConfigItem.ShowPermissions) && d?.mode !== undefined
            ? modeString(d.mode)
            : "",
        owned ? ownerName("passwd", d.uid!) : "",
        owned ? ownerName("group", d.gid!) : "",
        config(ConfigItem.ShowSize) && d && !d.isDirectory && d.size !== undefined
            ? sizeString(d.size)
            : "",
        notes.filter((note) => note).join("  "),
    ];
}

const SIZE_COLUMN = 3;

/** Build the `description` of all items of a folder, with the details in columns. */
export function updateDescriptions(items: FileItem[]) {
    const files = items.filter((item) => item.action === undefined);
    const rows = files.map((item) => ({ name: item.name, cells: cells(item) }));
    alignColumns(rows, SIZE_COLUMN).forEach((text, i) => {
        files[i].description = text || undefined;
    });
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
        !!config(ConfigItem.ShowLinkTarget)
    );
}

/** The name without the folders that it has when subfolders are searched. */
function baseName(item: FileItem): string {
    return item.name.slice(item.name.lastIndexOf("/") + 1);
}

/**
 * The item that `Enter` should open for the typed text: one whose name starts with it, or else
 * contains it, ignoring case. The shortest name wins, as in VS Code's own order.
 */
export function bestMatch(items: FileItem[], value: string): FileItem | undefined {
    const text = value.toLowerCase();
    const shortest = (matches: (name: string) => boolean) =>
        items
            .filter((item) => matches(baseName(item).toLowerCase()))
            .reduce<FileItem | undefined>(
                (best, item) =>
                    best && baseName(best).length <= baseName(item).length ? best : item,
                undefined,
            );
    return shortest((name) => name.startsWith(text)) ?? shortest((name) => name.includes(text));
}

export function itemIsDir(item: FileItem): boolean {
    if (item.fileType === undefined) {
        return false;
    }
    return (item.fileType & FileType.Directory) === FileType.Directory;
}

const collator = new Intl.Collator(undefined, { numeric: true });

export function fileRecordCompare(left: [string, FileType], right: [string, FileType]): -1 | 0 | 1 {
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
