import * as vscode from "vscode";
import { l10n, Uri } from "vscode";
import * as OS from "os";
import * as OSPath from "path";
import { None, Option, Some } from "@bodil/opt";
import { active, FileBrowser, openList, setContext } from "./browser";
import { forgetSettings } from "./config";
import { chooseDateFormat } from "./dates";
import { errorMessage } from "./files";
import { closeKeyList } from "./hint";
import { loadCharWidths } from "./measure";
import { Path } from "./path";
import { choosePlace, removeSelectedPlace } from "./places";
import { activeUri, trackRecent } from "./recent";
import { savingOf } from "./save";
import { whereClosed } from "./visits";

/** The first folder of the workspace, or the home folder. */
const startFolder = () =>
  vscode.workspace.workspaceFolders?.[0].uri ?? Uri.file(OS.homedir());

/** The commands that do something only while the list is open. */
const listCommands: { [name: string]: (list: FileBrowser) => unknown } = {
  stepIn: (list) => list.stepIn(),
  stepOut: (list) => list.stepOut(),
  goBack: (list) => list.goBack(),
  goForward: (list) => list.goForward(),
  actions: (list) => list.actions(),
  tabNext: (list) => list.tabCompletion(true),
  tabPrev: (list) => list.tabCompletion(false),
  openToSide: (list) => list.openActiveToSide(),
  searchSubfolders: (list) => list.toggleSearch(),
  searchContents: (list) => list.toggleContents(),
  calculateFolderSize: (list) => list.calculateSelectedSize(),
  toggleMark: (list) => list.toggleMark(),
  changeSort: (list) => list.changeSort(),
  toggleDotfiles: (list) => list.toggleDotfiles(),
  togglePreview: (list) => list.togglePreview(),
  showKeys: (list) => list.showKeyList(),
  newFolder: (list) => list.newFolder(),
};

export function activate(context: vscode.ExtensionContext) {
  setContext(false);
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(() => forgetSettings()),
  );
  trackRecent(context);

  const register = (name: string, callback: () => unknown) =>
    context.subscriptions.push(
      vscode.commands.registerCommand(`file-browser-plus.${name}`, callback),
    );

  let measuring = false;
  /** Resolves to false if it is running already, for another command. */
  const measure = async (again = false): Promise<boolean> => {
    if (measuring) {
      return false;
    }
    measuring = true;
    const changed = await loadCharWidths(context, again).catch((error) => {
      console.warn(`Can't measure the font: ${errorMessage(error)}`);
      return false;
    });
    measuring = false;
    if (changed) {
      active.ifSome((active) => active.realign());
    } else if (again) {
      vscode.window.showErrorMessage(l10n.t("Can't measure the font"));
    }
    return true;
  };
  register("measureFont", () => measure(true));

  register("open", async () => {
    if (active.isSome()) {
      // Its key was pressed again. Without this, VS Code would run its own command for it.
      active.value.show();
      return;
    }
    const uri = activeUri();
    let path = new Path(startFolder());
    let file: Option<string> = None;
    if (uri && uri.scheme !== "untitled") {
      path = new Path(uri);
      file = path.pop();
    }
    const last = await whereClosed();
    // The first time, before the list is shown, as the tab for it could close the list.
    if (!(await measure())) {
      return;
    }
    // `active` may have changed since it was looked at above.
    const opened = active as Option<FileBrowser>;
    if (opened.isSome()) {
      opened.value.show();
    } else if (last) {
      openList(last.folder, last.file, { search: last.search });
    } else {
      openList(path, file);
    }
  });
  register("rename", () =>
    active
      .chainNone(() =>
        Some(openList(new Path(activeUri() ?? startFolder()), None)),
      )
      .ifSome((active) => active.rename()),
  );
  for (const [name, run] of Object.entries(listCommands)) {
    register(name, () =>
      active.ifSome((list) => list.whenListed(() => run(list))),
    );
  }
  register("changeDateFormat", () =>
    active.match(
      (active) => active.whenListed(() => active.changeDateFormat()),
      () => chooseDateFormat(),
    ),
  );
  register("saveNewFile", async () => {
    const document = vscode.window.activeTextEditor?.document;
    if (!document?.isUntitled) {
      vscode.window.showInformationMessage(
        l10n.t("This is for new files that were never saved"),
      );
      return;
    }
    // A new file can have a path already, as those opened from the list.
    const folder = OSPath.isAbsolute(document.uri.fsPath)
      ? Path.fromFilePath(OSPath.dirname(document.uri.fsPath))
      : new Path(startFolder());
    if (await measure()) {
      active.ifSome((active) => active.dispose());
      openList(folder, None, { saving: savingOf(document) });
    }
  });
  register("goToPlace", async () => {
    if (active.isSome()) {
      const list = active.value;
      await list.whenListed(() => list.showPlaces());
      return;
    }
    const path = await choosePlace();
    if (path && (await measure())) {
      await openList(path.parent(), None).goTo(path);
    }
  });
  register("closeKeys", closeKeyList);
  register("removeBookmark", removeSelectedPlace);
}

export function deactivate() {}
