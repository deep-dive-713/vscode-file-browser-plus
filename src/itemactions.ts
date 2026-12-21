import * as vscode from "vscode";
import { action, Action } from "./action";
import { FileItem } from "./fileitem";
import { Path } from "./path";
import { canUseNodeFs, isWindows } from "./stat";

/** What can be done with a file. `hint` tells its permissions. */
export function fileActions(path: Path, hint: string): FileItem[] {
  const nodeFs = canUseNodeFs(path.uri);
  const items: FileItem[] = [
    action("$(file) Open this file", Action.OpenFile),
    action(
      "$(split-horizontal) Open this file to the side",
      Action.OpenFileBeside,
    ),
    action("$(go-to-file) Open with…", Action.OpenWith),
    action("$(diff) Compare with…", Action.CompareWith),
    action("$(bookmark) Bookmark this file", Action.AddPlace),
    action("$(files) Copy this file to…", Action.CopyTo),
    action("$(copy) Duplicate this file", Action.Duplicate),
    action("$(arrow-swap) Move this file to…", Action.MoveTo),
    action("$(edit) Rename this file", Action.RenameFile),
    action("$(trash) Delete this file", Action.DeleteFile),
  ];
  if (nodeFs && !isWindows) {
    items.push(
      action(`$(key) Change permissions${hint}`, Action.ChangePermissions),
    );
  }
  items.push(
    action("$(clippy) Copy the path of this file", Action.CopyPath),
    ...relativePathAction(path),
    ...revealAction(path),
    action("$(terminal) Open a terminal in this folder", Action.OpenTerminal),
    action("$(new-file) New file in this folder", Action.NewFile),
    action("$(new-folder) New folder in this folder", Action.NewFolderHere),
  );
  return items;
}

/** What can be done with a folder. `hint` tells its permissions. */
export function folderActions(path: Path, hint: string): FileItem[] {
  const nodeFs = canUseNodeFs(path.uri);
  const items: FileItem[] = [
    action("$(folder-opened) Open this folder", Action.OpenFolder),
    action(
      "$(folder-opened) Open this folder in a new window",
      Action.OpenFolderInNewWindow,
    ),
    ...(inWorkspace(path)
      ? []
      : [
          action(
            "$(root-folder) Add this folder to the workspace",
            Action.AddToWorkspace,
          ),
        ]),
    action("$(bookmark) Bookmark this folder", Action.AddPlace),
    action("$(files) Copy this folder to…", Action.CopyTo),
    action("$(copy) Duplicate this folder", Action.Duplicate),
    action("$(arrow-swap) Move this folder to…", Action.MoveTo),
    action("$(edit) Rename this folder", Action.RenameFile),
    action("$(trash) Delete this folder", Action.DeleteFile),
  ];
  if (nodeFs) {
    items.push(action("$(dashboard) Calculate folder size", Action.FolderSize));
  }
  if (nodeFs && !isWindows) {
    items.push(
      action(`$(key) Change permissions${hint}`, Action.ChangePermissions),
    );
  }
  items.push(
    action("$(clippy) Copy the path of this folder", Action.CopyPath),
    ...relativePathAction(path),
    ...revealAction(path),
    action("$(terminal) Open a terminal in this folder", Action.OpenTerminal),
    action("$(new-file) New file in the parent folder", Action.NewFile),
    action(
      "$(new-folder) New folder in the parent folder",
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
    ...(name === ".." ? [Action.FolderSize] : []),
  ];
  return [
    ...items.filter((item) => !without.includes(item.action!)),
    ...(name === "."
      ? [
          action("$(new-file) New file in this folder", Action.NewFile),
          action(
            "$(new-folder) New folder in this folder",
            Action.NewFolderHere,
          ),
        ]
      : []),
  ];
}

/** Only for what is inside a folder of the workspace. */
function relativePathAction(path: Path): FileItem[] {
  const root = vscode.workspace.getWorkspaceFolder(path.uri);
  return root && !new Path(root.uri).equals(path)
    ? [action("$(clippy) Copy the relative path", Action.CopyRelativePath)]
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
  const name =
    isWindows || remote === "wsl"
      ? "Windows File Explorer"
      : process.platform === "darwin"
        ? "Finder"
        : "the file manager";
  return [action(`$(folder-library) Show in ${name}`, Action.RevealInOS)];
}

function inWorkspace(folder: Path): boolean {
  return !!vscode.workspace.workspaceFolders?.some((f) =>
    new Path(f.uri).equals(folder),
  );
}
