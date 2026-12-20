import * as vscode from "vscode";
import * as OS from "os";
import { Uri } from "vscode";
import { config, ConfigItem } from "./extension";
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

/** Let the user choose one of the places. */
export async function choosePlace(): Promise<Path | undefined> {
    const items = [...places()].map(([name, path]) => ({
        label: `$(bookmark) ${name}`,
        description: path.fsPath,
        path,
    }));
    const choice = await vscode.window.showQuickPick(items, {
        placeHolder: "Choose a place (add more from the actions of a file or folder)",
        matchOnDescription: true,
    });
    return choice?.path;
}

/** Ask for a short name and store the file or folder under it in the user's settings. */
export async function addPlace(target: Path) {
    const known = places();
    const name = await vscode.window.showInputBox({
        prompt: `Short name for ${target.fsPath}. Type it with a / in the browser to go there.`,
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
    const settings = vscode.workspace.getConfiguration("file-browser-plus");
    const current = settings.inspect<{ [name: string]: string }>(ConfigItem.Places)?.globalValue;
    await settings.update(
        ConfigItem.Places,
        { ...current, [name.trim()]: target.fsPath },
        vscode.ConfigurationTarget.Global,
    );
}
