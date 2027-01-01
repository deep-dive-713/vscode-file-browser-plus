import * as vscode from "vscode";
import { l10n } from "vscode";
import { action, Action } from "./action";
import { FileItem } from "./fileitem";
import { addKeywords, keywordOf } from "./keywords";
import { Path } from "./path";
import { canUseNodeFs, isWindows } from "./stat";

/** What can be done with a file. `hint` tells its permissions. */
export function fileActions(path: Path, hint: string): FileItem[] {
  const nodeFs = canUseNodeFs(path.uri);
  const items: FileItem[] = [
    action(`$(file) ${l10n.t("Open this file")}`, Action.OpenFile),
    action(
      `$(split-horizontal) ${l10n.t("Open this file to the side")}`,
      Action.OpenFileBeside,
    ),
    action(`$(go-to-file) ${l10n.t("Open with…")}`, Action.OpenWith),
    action(`$(diff) ${l10n.t("Compare with…")}`, Action.CompareWith),
    action(`$(bookmark) ${l10n.t("Bookmark this file")}`, Action.AddPlace),
    action(`$(files) ${l10n.t("Copy this file to…")}`, Action.CopyTo),
    action(`$(copy) ${l10n.t("Duplicate this file")}`, Action.Duplicate),
    action(`$(arrow-swap) ${l10n.t("Move this file to…")}`, Action.MoveTo),
    action(`$(edit) ${l10n.t("Rename this file")}`, Action.RenameFile),
    action(`$(trash) ${l10n.t("Delete this file")}`, Action.DeleteFile),
  ];
  if (nodeFs && !isWindows) {
    items.push(
      action(
        `$(key) ${l10n.t("Change permissions")}${hint}`,
        Action.ChangePermissions,
      ),
    );
  }
  items.push(
    action(
      `$(clippy) ${l10n.t("Copy the absolute path of this file")}`,
      Action.CopyPath,
    ),
    ...relativePathAction(path, l10n.t("Copy the relative path of this file")),
    ...revealAction(path),
    action(
      `$(terminal) ${l10n.t("Open a terminal in this folder")}`,
      Action.OpenTerminal,
    ),
    action(`$(new-file) ${l10n.t("New file in this folder")}`, Action.NewFile),
    action(
      `$(new-folder) ${l10n.t("New folder in this folder")}`,
      Action.NewFolderHere,
    ),
  );
  return items;
}

/** What can be done with a folder. `hint` tells its permissions. */
export function folderActions(path: Path, hint: string): FileItem[] {
  const nodeFs = canUseNodeFs(path.uri);
  const items: FileItem[] = [
    action(`$(folder-opened) ${l10n.t("Open this folder")}`, Action.OpenFolder),
    action(
      `$(folder-opened) ${l10n.t("Open this folder in a new window")}`,
      Action.OpenFolderInNewWindow,
    ),
    ...(inWorkspace(path)
      ? []
      : [
          action(
            `$(root-folder) ${l10n.t("Add this folder to the workspace")}`,
            Action.AddToWorkspace,
          ),
        ]),
    action(`$(bookmark) ${l10n.t("Bookmark this folder")}`, Action.AddPlace),
    action(`$(files) ${l10n.t("Copy this folder to…")}`, Action.CopyTo),
    action(`$(copy) ${l10n.t("Duplicate this folder")}`, Action.Duplicate),
    action(`$(arrow-swap) ${l10n.t("Move this folder to…")}`, Action.MoveTo),
    action(`$(edit) ${l10n.t("Rename this folder")}`, Action.RenameFile),
    action(`$(trash) ${l10n.t("Delete this folder")}`, Action.DeleteFile),
  ];
  if (nodeFs) {
    items.push(
      action(
        `$(dashboard) ${l10n.t("Calculate folder size")}`,
        Action.FolderSize,
      ),
    );
  }
  if (nodeFs && !isWindows) {
    items.push(
      action(
        `$(key) ${l10n.t("Change permissions")}${hint}`,
        Action.ChangePermissions,
      ),
    );
  }
  items.push(
    action(
      `$(clippy) ${l10n.t("Copy the absolute path of this folder")}`,
      Action.CopyPath,
    ),
    ...relativePathAction(
      path,
      l10n.t("Copy the relative path of this folder"),
    ),
    ...revealAction(path),
    action(
      `$(terminal) ${l10n.t("Open a terminal in this folder")}`,
      Action.OpenTerminal,
    ),
    action(
      `$(new-file) ${l10n.t("New file in the parent folder")}`,
      Action.NewFile,
    ),
    action(
      `$(new-folder) ${l10n.t("New folder in the parent folder")}`,
      Action.NewFolderHere,
    ),
  );
  return items;
}

/**
 * Of the actions on a folder, those for `.` or `..`. None that would copy, move or remove it,
 * as the user may take it for something in the list.
 */
export function dotActions(items: FileItem[], name: string): FileItem[] {
  const without = [
    Action.CopyTo,
    Action.MoveTo,
    Action.Duplicate,
    Action.RenameFile,
    Action.DeleteFile,
    Action.NewFile,
    Action.NewFolderHere,
  ];
  return [
    ...items.filter((item) => !without.includes(item.action!)),
    ...(name === "."
      ? [
          action(
            `$(new-file) ${l10n.t("New file in this folder")}`,
            Action.NewFile,
          ),
          action(
            `$(new-folder) ${l10n.t("New folder in this folder")}`,
            Action.NewFolderHere,
          ),
        ]
      : []),
  ];
}

/** Leave only those that match the typed text, also by their keywords. */
export function findable(items: FileItem[]): FileItem[] {
  return addKeywords(items, (item) => keywordOf(item.action)).map((item) => ({
    ...item,
    alwaysShow: false,
  }));
}

/** Only for what is inside a folder of the workspace. */
function relativePathAction(path: Path, label: string): FileItem[] {
  const root = vscode.workspace.getWorkspaceFolder(path.uri);
  return root && !new Path(root.uri).equals(path)
    ? [action(`$(clippy) ${label}`, Action.CopyRelativePath)]
    : [];
}

/** Not over SSH, where the file manager would open on the other computer, if at all. */
function revealAction(path: Path): FileItem[] {
  const remote = vscode.env.remoteName;
  if (
    !canUseNodeFs(path.uri) ||
    vscode.env.uiKind !== vscode.UIKind.Desktop ||
    (remote !== undefined && remote !== "wsl")
  ) {
    return [];
  }
  const show =
    isWindows || remote === "wsl"
      ? l10n.t("Show in Windows File Explorer")
      : process.platform === "darwin"
        ? l10n.t("Show in Finder")
        : l10n.t("Show in the file manager");
  return [action(`$(folder-library) ${show}`, Action.RevealInOS)];
}

function inWorkspace(folder: Path): boolean {
  return !!vscode.workspace.workspaceFolders?.some((f) =>
    new Path(f.uri).equals(folder),
  );
}
