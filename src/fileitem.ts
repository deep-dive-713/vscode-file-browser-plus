import { QuickPickItem, QuickInputButton, FileType, ThemeIcon } from "vscode";
import { Action } from "./action";
import { config, ConfigItem } from "./extension";
import { ownerName } from "./owners";
import { EntryDetails, isWindows, modeString, sizeString } from "./stat";

export const openToSideButton: QuickInputButton = {
    iconPath: new ThemeIcon("split-horizontal"),
    tooltip: "Open to the side",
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
    /** Shown before the details when an ignore file matches, e.g. `(in .gitignore)`. */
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
                break;
            case FileType.Directory | FileType.SymbolicLink:
                this.label = `$(file-symlink-directory) ${name}`;
                break;
            case FileType.File | FileType.SymbolicLink:
                this.label = `$(file-symlink-file) ${name}`;
                this.buttons = [openToSideButton];
                break;
            default:
                this.label = `$(file) ${name}`;
                this.buttons = [openToSideButton];
                break;
        }
    }
}

/** Build the `description` (ignore label, permissions, size, link target, extra text). */
export function updateDescription(item: FileItem) {
    const parts: string[] = [];
    if (item.ignoredLabel) {
        parts.push(item.ignoredLabel);
    }
    const d = item.details;
    if (d) {
        if (!isWindows && config(ConfigItem.ShowPermissions) && d.mode !== undefined) {
            parts.push(modeString(d.mode));
        }
        if (ownersWanted() && d.uid !== undefined && d.gid !== undefined) {
            parts.push(`${ownerName("passwd", d.uid)} ${ownerName("group", d.gid)}`);
        }
        if (config(ConfigItem.ShowSize) && !d.isDirectory && d.size !== undefined) {
            parts.push(sizeString(d.size));
        }
        if (config(ConfigItem.ShowLinkTarget) && d.linkTarget !== undefined) {
            parts.push(`→ ${d.linkTarget}`);
        }
    }
    if (item.extraDescription) {
        parts.push(item.extraDescription);
    }
    item.description = parts.length > 0 ? parts.join("  ") : undefined;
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
