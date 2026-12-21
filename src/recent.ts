import * as vscode from "vscode";
import * as OS from "os";
import * as OSPath from "path";
import { config, ConfigItem } from "./extension";

/** Paths, the latest first. */
export interface Recent {
    folders: string[];
    files: string[];
}

/** More than are listed, as some of them are left out there. */
const STORED = 50;

let state: vscode.Memento | undefined;
let paused = false;
/**
 * The state as this window knows it. Right after an update, VS Code can give the value before it
 * for a moment.
 */
let current: Recent | undefined;

/** VS Code shares the state between this computer and those reached by SSH or WSL. */
const key = `recent:${vscode.env.remoteName ?? ""}:${OS.hostname()}`;

function load(): Recent {
    return (current ??= state?.get<Recent>(key) ?? { folders: [], files: [] });
}

async function store(recent: Recent) {
    current = recent;
    await state?.update(key, recent);
}

/** The file in the active editor. Images and notebooks are in no text editor of their own. */
export function activeUri(): vscode.Uri | undefined {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    if (input instanceof vscode.TabInputCustom || input instanceof vscode.TabInputNotebook) {
        return input.uri;
    }
    return vscode.window.activeTextEditor?.document.uri;
}

function rememberActive() {
    const uri = activeUri();
    if (paused || uri?.scheme !== "file" || maxItems() === 0) {
        return;
    }
    const add = (path: string, paths: string[]) =>
        [path, ...paths.filter((other) => other !== path)].slice(0, STORED);
    const { folders, files } = load();
    if (files[0] !== uri.fsPath) {
        store({
            folders: add(OSPath.dirname(uri.fsPath), folders),
            files: add(uri.fsPath, files),
        });
    }
}

/** How many folders and how many files to list. */
function maxItems(): number {
    return config<number>(ConfigItem.RecentMaxItems) ?? 10;
}

/** Remember each file that is shown in an editor, and its folder. */
export function trackRecent(context: vscode.ExtensionContext) {
    state = context.globalState;
    rememberActive();
    context.subscriptions.push(
        vscode.window.onDidChangeActiveTextEditor(rememberActive),
        vscode.window.tabGroups.onDidChangeTabs(rememberActive),
        vscode.window.onDidChangeWindowState(({ focused }) => {
            if (focused) {
                // Another window may have changed it.
                current = undefined;
            }
        }),
    );
}

/** Files that are only previewed are not remembered. */
export function pauseRecent(pause: boolean) {
    paused = pause;
    rememberActive();
}

/** The recent folders and files to list, without those in `skip`. */
export function recent(skip: string[]): Recent {
    const listed = (paths: string[]) =>
        paths.filter((path) => !skip.includes(path)).slice(0, maxItems());
    const { folders, files } = load();
    return { folders: listed(folders), files: listed(files) };
}

export async function forgetRecent(path: string) {
    const without = (paths: string[]) => paths.filter((other) => other !== path);
    const { folders, files } = load();
    await store({ folders: without(folders), files: without(files) });
}

/** All the recent files that are remembered, the latest first, even if not listed. */
export function recentFiles(): string[] {
    return load().files;
}
