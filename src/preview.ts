import * as vscode from "vscode";
import { Uri } from "vscode";
import { config, ConfigItem } from "./config";
import { pauseRecent } from "./recent";

/** Larger files take a while to open. */
const MAX_SIZE = 5 * 1024 * 1024;
/** Photos are often larger than text files, and open faster. */
const MAX_IMAGE_SIZE = 30 * 1024 * 1024;
/** What VS Code shows as an image. Some versions open SVG files as text, and so does the preview. */
const IMAGE = /\.(jpe?g|jpe|png|bmp|gif|ico|webp|avif|svg)$/i;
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
  return tab.input instanceof vscode.TabInputText
    ? tab.input.uri.toString()
    : otherUri(tab)?.toString();
}

/** What is open in the tab when it is in no text editor, such as an image. */
function otherUri(tab: vscode.Tab | undefined): Uri | undefined {
  const input = tab?.input;
  return input instanceof vscode.TabInputCustom ||
    input instanceof vscode.TabInputNotebook
    ? input.uri
    : undefined;
}

/** Shows files behind the list, and puts the editor back afterwards. */
export class Preview {
  private timer?: NodeJS.Timeout;
  /** Increased for every request, so an older one can tell that it is stale. */
  private job = 0;
  /** What was shown before the first preview. */
  private before?: {
    editor?: vscode.TextEditor;
    /** Shown instead of `editor`, which may be one in another group then. */
    other?: Uri;
    column?: vscode.ViewColumn;
    isPreview: boolean;
  };
  /** The tab opened for the last preview. Undefined when the file already had a tab. */
  private shown?: {
    uri: string;
    column?: vscode.ViewColumn;
    isPreview: boolean;
  };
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

  private async open(
    uri: Uri,
    position: vscode.Position | undefined,
    isStale: () => boolean,
  ) {
    try {
      // A line found in an SVG file is in its text.
      const isImage = !position && IMAGE.test(uri.path);
      const maxSize = isImage ? MAX_IMAGE_SIZE : MAX_SIZE;
      if (isStale() || (await vscode.workspace.fs.stat(uri)).size > maxSize) {
        return;
      }
      const document = isImage
        ? undefined
        : await vscode.workspace.openTextDocument(uri);
      if (isStale()) {
        return;
      }
      if (!this.before) {
        const { activeTab, viewColumn } =
          vscode.window.tabGroups.activeTabGroup;
        this.before = {
          editor: vscode.window.activeTextEditor,
          other: otherUri(activeTab),
          column: viewColumn,
          isPreview: !!activeTab?.isPreview,
        };
        pauseRecent(true);
      }
      const selection = position && new vscode.Range(position, position);
      const group = vscode.window.tabGroups.activeTabGroup;
      const name = (document?.uri ?? uri).toString();
      const last = this.shown;
      const hadTab = group.tabs.some((tab) => uriOf(tab) === name);
      const options = { preserveFocus: true, preview: true };
      if (document) {
        await vscode.window.showTextDocument(document, {
          ...options,
          selection,
        });
      } else {
        await vscode.commands.executeCommand("vscode.open", uri, options);
      }
      if (last?.uri === name && last.column === group.viewColumn) {
        return;
      }
      // VS Code reuses the tab only if `workbench.editor.enablePreview` is on.
      await this.closeShown();
      if (!hadTab) {
        this.shown = { uri: name, column: group.viewColumn, isPreview: false };
        this.shown.isPreview = !!this.shownTab()?.isPreview;
      }
    } catch {
      // Not a text file, or not readable. Opening it tells why.
    }
  }

  private shownTab(): vscode.Tab | undefined {
    const shown = this.shown;
    return vscode.window.tabGroups.all
      .find((group) => group.viewColumn === shown?.column)
      ?.tabs.find((tab) => uriOf(tab) === shown?.uri);
  }

  /** Close the tab of the last preview, unless it is `except` or the user has kept or edited it. */
  async closeShown(except?: Uri, preserveFocus = true) {
    const tab = this.shownTab();
    const shown = this.shown;
    this.shown = undefined;
    if (!tab || !shown || shown.uri === except?.toString()) {
      return;
    }
    const kept = tab.isPinned || (shown.isPreview && !tab.isPreview);
    if (!kept && !tab.isDirty) {
      await vscode.window.tabGroups.close(tab, preserveFocus);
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
    { editor, other, column, isPreview }: NonNullable<Preview["before"]>,
    preserveFocus: boolean,
  ) {
    await this.closeShown(undefined, preserveFocus);
    if (other) {
      await vscode.commands.executeCommand("vscode.open", other, {
        viewColumn: column,
        preview: isPreview,
        preserveFocus,
      });
    } else if (editor) {
      await vscode.window.showTextDocument(editor.document.uri, {
        viewColumn: editor.viewColumn,
        selection: editor.selection,
        preview: isPreview,
        preserveFocus,
      });
    }
  }
}
