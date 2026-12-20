import * as vscode from "vscode";
import * as OS from "os";
import * as OSPath from "path";
import { Uri } from "vscode";
import { config, ConfigItem } from "./extension";
import { keyHint, showKeys } from "./hint";
import { iconOf } from "./icons";
import { Path } from "./path";
import { activeUri, forgetRecent, recent } from "./recent";

/**
 * The folders and files of the `places` setting by their short names. Those that don't apply are
 * left out.
 */
export function places(): Map<string, Path> {
    const result = new Map<string, Path>();
    const setting = config<{ [name: string]: unknown }>(ConfigItem.Places) ?? {};
    for (const [name, value] of Object.entries(setting)) {
        const path = typeof value === "string" ? expand(value) : undefined;
        if (path) {
            result.set(name, path);
        }
    }
    return result;
}

function expand(value: string): Path | undefined {
    const match = /^(~|\$\{userHome\}|\$\{workspaceFolder\})(?:[\\/]+(.*))?$/.exec(value);
    if (!match) {
        return value ? Path.fromFilePath(value) : undefined;
    }
    const base =
        match[1] === "${workspaceFolder}"
            ? vscode.workspace.workspaceFolders?.[0].uri
            : Uri.file(OS.homedir());
    return base && new Path(match[2] ? Uri.joinPath(base, match[2]) : base);
}

const removeButton: vscode.QuickInputButton = {
    iconPath: new vscode.ThemeIcon("trash"),
    tooltip: "Remove this bookmark (keeps the file or folder)",
};

const forgetButton: vscode.QuickInputButton = {
    iconPath: new vscode.ThemeIcon("trash"),
    tooltip: "Remove from this list (keeps the file or folder)",
};

interface PlaceItem extends vscode.QuickPickItem {
    /** The name of a bookmark, or undefined for the others. */
    name?: string;
    path?: Path;
    /** Whether it is a recent file or folder, which can be removed from the list. */
    recent?: boolean;
}

/** Removes the selected place while `choosePlace` is open. */
let removeSelected: (() => void) | undefined;

export function removeSelectedPlace() {
    removeSelected?.();
}

const setContext = (open: boolean) =>
    vscode.commands.executeCommand("setContext", "inFileBrowserPlusBookmarks", open);

/** Recent files or folders under a heading. */
function recentItems(heading: string, paths: string[], type: vscode.FileType): PlaceItem[] {
    const items = paths.map((fsPath) => {
        const path = Path.fromFilePath(fsPath);
        const { prefix, ...icon } = iconOf(path.uri, type);
        return {
            ...icon,
            path,
            label: prefix + (OSPath.basename(fsPath) || fsPath),
            description: fsPath,
            recent: true,
            buttons: [forgetButton],
        };
    });
    const separator = { label: heading, kind: vscode.QuickPickItemKind.Separator };
    return items.length > 0 ? [separator, ...items] : [];
}

/**
 * Let the user choose one of the places or a recent file or folder, or remove some. `listed` is
 * the folder that the user is in already.
 */
export function choosePlace(listed?: Path, foldersOnly = false): Promise<Path | undefined> {
    const picker = vscode.window.createQuickPick<PlaceItem>();
    const editor = activeUri()?.fsPath;
    const refresh = () => {
        const own = ownPlaces();
        const bookmarks = [...places()];
        // Nothing that is listed above or that the user is in already.
        const skip = [...bookmarks.map(([, path]) => path), ...(listed ? [listed] : [])].map(
            (path) => path.fsPath,
        );
        // Each folder of the workspace, when there are several.
        const roots = vscode.workspace.workspaceFolders ?? [];
        const rootItems = roots
            .filter(({ uri }) => roots.length > 1 && !skip.includes(uri.fsPath))
            .map(({ name, uri }) => ({
                path: new Path(uri),
                label: `$(root-folder) ${name}`,
                description: uri.fsPath,
            }));
        skip.push(...rootItems.map(({ path }) => path.fsPath));
        const { folders, files } = recent(editor ? [...skip, editor] : skip);
        const heading = { label: "Workspace folders", kind: vscode.QuickPickItemKind.Separator };
        picker.items = [
            ...bookmarks.map(([name, path]) => ({
                name,
                path,
                label: `$(bookmark) ${name}`,
                description: path.fsPath,
                // The others come from the defaults or from the settings of the workspace.
                buttons: name in own ? [removeButton] : [],
            })),
            ...(rootItems.length > 0 ? [heading, ...rootItems] : []),
            ...recentItems("Recent folders", folders, vscode.FileType.Directory),
            ...(foldersOnly ? [] : recentItems("Recent files", files, vscode.FileType.File)),
        ];
    };
    refresh();
    const text = "Choose a bookmark or a recent item";
    const keys = keyHint(
        "Enter: open",
        "Delete: remove from this list",
        "To add a bookmark: Ctrl+A on a file or folder",
    );
    picker.placeholder = showKeys(picker, keys) ? text : keys;
    picker.matchOnDescription = true;
    picker.title = "Bookmarks and Recent";
    picker.buttons = [vscode.QuickInputButtons.Back];
    picker.onDidTriggerButton(() => picker.hide());
    return new Promise((resolve) => {
        const remove = async (item: PlaceItem) => {
            const { name, path } = item;
            const index = picker.items.indexOf(item);
            const refreshHere = () => {
                refresh();
                // Select the next one, to remove several in a row.
                const next =
                    picker.items.slice(index).find((other) => other.path) ??
                    picker.items.filter((other) => other.path).pop();
                picker.activeItems = next ? [next] : [];
            };
            if (name === undefined) {
                if (path && item.recent) {
                    await forgetRecent(path.fsPath);
                    refreshHere();
                }
                return;
            }
            if (!(name in ownPlaces())) {
                vscode.window.showInformationMessage(
                    `"${name}" is not in your own settings, so it can't be removed here`,
                );
                return;
            }
            try {
                await removePlace(name, refresh);
                refreshHere();
            } catch (error) {
                vscode.window.showErrorMessage(`Failed to remove "${name}": ${error}`);
            }
        };
        picker.onDidTriggerItemButton(({ item }) => remove(item));
        const removeThis = () => {
            const [item] = picker.activeItems;
            if (item) {
                remove(item);
            }
        };
        removeSelected = removeThis;
        setContext(true);
        picker.onDidAccept(() => {
            const [item] = picker.selectedItems;
            if (item) {
                resolve(item.path);
                picker.hide();
            }
        });
        picker.onDidHide(() => {
            if (removeSelected === removeThis) {
                removeSelected = undefined;
                setContext(false);
            }
            resolve(undefined);
            picker.dispose();
        });
        picker.show();
    });
}

/** The places in the user's own settings. */
function ownPlaces(): { [name: string]: string } {
    const settings = vscode.workspace.getConfiguration("file-browser-plus");
    return settings.inspect<{ [name: string]: string }>(ConfigItem.Places)?.globalValue ?? {};
}

async function savePlaces(own: { [name: string]: string }) {
    await vscode.workspace
        .getConfiguration("file-browser-plus")
        .update(
            ConfigItem.Places,
            Object.keys(own).length > 0 ? own : undefined,
            vscode.ConfigurationTarget.Global,
        );
}

async function removePlace(name: string, onUndo: () => void) {
    const { [name]: removed, ...others } = ownPlaces();
    if (removed === undefined) {
        return;
    }
    await savePlaces(others);
    vscode.window
        .showInformationMessage(`Removed the bookmark "${name}"`, "Undo")
        .then(async (choice) => {
            if (choice === "Undo") {
                await savePlaces({ ...ownPlaces(), [name]: removed });
                onUndo();
            }
        });
}

/** Ask for a short name and store the file or folder under it in the user's settings. */
export async function addPlace(target: Path) {
    const known = places();
    const name = await vscode.window.showInputBox({
        prompt: `Bookmark name for ${target.fsPath}. Open it with Ctrl+B, or by typing the name and a /.`,
        validateInput: (value) => {
            const text = value.trim();
            if (["", "~", ".", ".."].includes(text) || /[\\/]/.test(text)) {
                return "Enter a name without / that is not ~, . or ..";
            }
            const replaced = known.get(text);
            return (
                replaced && {
                    message: `Replaces ${replaced.fsPath}`,
                    severity: vscode.InputBoxValidationSeverity.Warning,
                }
            );
        },
    });
    if (name === undefined) {
        return;
    }
    await savePlaces({ ...ownPlaces(), [name.trim()]: target.fsPath });
}
