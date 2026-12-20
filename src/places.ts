import * as vscode from "vscode";
import * as OS from "os";
import { Uri } from "vscode";
import { config, ConfigItem } from "./extension";
import { keyHint, showKeys } from "./hint";
import { Path } from "./path";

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

/** Removes the selected place while `choosePlace` is open. */
let removeSelected: (() => void) | undefined;

export function removeSelectedPlace() {
    removeSelected?.();
}

const setContext = (open: boolean) =>
    vscode.commands.executeCommand("setContext", "inFileBrowserPlusBookmarks", open);

/** Let the user choose one of the places, or remove some. */
export function choosePlace(): Promise<Path | undefined> {
    const picker = vscode.window.createQuickPick<vscode.QuickPickItem & { name: string }>();
    const known = new Map<string, Path>();
    const refresh = () => {
        const own = ownPlaces();
        known.clear();
        places().forEach((path, name) => known.set(name, path));
        picker.items = [...known].map(([name, path]) => ({
            name,
            label: `$(bookmark) ${name}`,
            description: path.fsPath,
            // The others come from the defaults or from the settings of the workspace.
            buttons: name in own ? [removeButton] : [],
        }));
    };
    refresh();
    const text = "Choose a bookmark";
    const keys = keyHint(
        "Enter: open",
        "Delete: remove the bookmark",
        "To add one: Ctrl+A on a file or folder",
    );
    picker.placeholder = showKeys(picker, keys) ? text : keys;
    picker.matchOnDescription = true;
    picker.title = "Bookmarks";
    picker.buttons = [vscode.QuickInputButtons.Back];
    picker.onDidTriggerButton(() => picker.hide());
    return new Promise((resolve) => {
        const remove = async (item: { name: string }) => {
            if (!(item.name in ownPlaces())) {
                vscode.window.showInformationMessage(
                    `"${item.name}" is not in your own settings, so it can't be removed here`,
                );
                return;
            }
            try {
                await removePlace(item.name, refresh);
                refresh();
            } catch (error) {
                vscode.window.showErrorMessage(`Failed to remove "${item.name}": ${error}`);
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
                resolve(known.get(item.name));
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
