import * as vscode from "vscode";
import { Uri } from "vscode";
import { config, ConfigItem } from "./extension";
import { pauseRecent } from "./recent";

/** Larger files take a while to open. */
const MAX_SIZE = 5 * 1024 * 1024;
/** Don't open each file that is passed while an arrow key is held down. */
const DELAY = 150;

/** What was chosen last in this window. */
let chosen: boolean | undefined;

export function previewWanted(): boolean {
    return chosen ?? !!config(ConfigItem.PreviewFiles);
}

export function togglePreview() {
    chosen = !previewWanted();
}

function uriOf(tab: vscode.Tab): string | undefined {
    return tab.input instanceof vscode.TabInputText ? tab.input.uri.toString() : undefined;
}

const allTabs = () => vscode.window.tabGroups.all.flatMap((group) => group.tabs);

/** Shows files behind the list, and puts the editor back afterwards. */
export class Preview {
    private timer?: NodeJS.Timeout;
    /** Increased for every request, so an older one can tell that it is stale. */
    private job = 0;
    /** What was shown before the first preview. */
    private before?: { editor?: vscode.TextEditor; isPreview: boolean; open: Set<string> };
    /** The last preview that was started, to wait for it. */
    private running: Promise<void> = Promise.resolve();

    /** Show `uri` soon, unless something else is asked for before that. */
    show(uri: Uri, position?: vscode.Position) {
        const job = ++this.job;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
            this.running = this.running.then(() =>
                this.open(uri, position, () => this.job !== job),
            );
        }, DELAY);
    }

    private async open(uri: Uri, position: vscode.Position | undefined, isStale: () => boolean) {
        try {
            if (isStale() || (await vscode.workspace.fs.stat(uri)).size > MAX_SIZE) {
                return;
            }
            const document = await vscode.workspace.openTextDocument(uri);
            if (isStale()) {
                return;
            }
            if (!this.before) {
                this.before = {
                    editor: vscode.window.activeTextEditor,
                    isPreview: !!vscode.window.tabGroups.activeTabGroup.activeTab?.isPreview,
                    open: new Set(allTabs().flatMap((tab) => uriOf(tab) ?? [])),
                };
                pauseRecent(true);
            }
            const selection = position && new vscode.Range(position, position);
            await vscode.window.showTextDocument(document, {
                preserveFocus: true,
                preview: true,
                selection,
            });
        } catch {
            // Not a text file, or not readable. Opening it tells why.
        }
    }

    /**
     * Stop. With `restore`, show what was shown before, otherwise leave the last preview. With
     * `preserveFocus`, the list stays open.
     */
    async end(restore: boolean, preserveFocus = false) {
        this.job++;
        clearTimeout(this.timer);
        await this.running;
        const before = this.before;
        if (!before) {
            return;
        }
        this.before = undefined;
        try {
            if (restore) {
                await this.restore(before, preserveFocus);
            }
        } finally {
            pauseRecent(false);
        }
    }

    private async restore(
        { editor, isPreview, open }: NonNullable<Preview["before"]>,
        preserveFocus: boolean,
    ) {
        const isNew = (tab: vscode.Tab) => {
            const uri = uriOf(tab);
            return tab.isPreview && uri !== undefined && !open.has(uri);
        };
        await vscode.window.tabGroups.close(allTabs().filter(isNew), preserveFocus);
        if (editor) {
            await vscode.window.showTextDocument(editor.document.uri, {
                viewColumn: editor.viewColumn,
                selection: editor.selection,
                preview: isPreview,
                preserveFocus,
            });
        }
    }
}
