import * as FS from "fs";
import * as OSPath from "path";
import * as vscode from "vscode";
import { FileType, InputBoxValidationSeverity } from "vscode";
import { fileRecordCompare } from "./fileitem";
import {
  chmodAll,
  countTree,
  EntryDetails,
  modeString,
  octalString,
  parseChmod,
  readAllDetails,
} from "./stat";
import { errorMessage } from "./files";

/** What a permission change applies to. */
interface PermissionTargets {
  paths: string[];
  recursive: boolean;
  /** Whether any of the paths is a folder. */
  hasFolder: boolean;
  description: string;
}

/**
 * Change the permissions of `path` (like `M` in dired). For a folder, first ask whether to change
 * only the folder, the folder and everything under it (`chmod -R`), or items picked from inside
 * the folder.
 */
export async function changePermissions(path: string) {
  try {
    // For a symbolic link, change the file or folder it points to.
    const target = await FS.promises.realpath(path);
    const st = await FS.promises.stat(target);
    const targets = st.isDirectory()
      ? await choosePermissionTargets(target)
      : {
          paths: [target],
          recursive: false,
          hasFolder: false,
          description: OSPath.basename(target),
        };
    if (targets && targets.paths.length > 0) {
      await askAndChmod(targets);
    }
  } catch (error) {
    vscode.window.showErrorMessage(
      `Can't change permissions: ${errorMessage(error)}`,
    );
  }
}

/** ` (now rwxr-xr-x 755)` for `path`, or an empty string. */
export async function modeHint(path: string): Promise<string> {
  // Follow a symbolic link, because changing its permissions changes the target.
  const st = await FS.promises.stat(path).catch(() => undefined);
  return st ? ` (now ${modeString(st.mode)} ${octalString(st.mode)})` : "";
}

/** Ask which items of a folder to change. Returns undefined when cancelled. */
async function choosePermissionTargets(
  folder: string,
): Promise<PermissionTargets | undefined> {
  const name = OSPath.basename(folder);
  const only = `$(folder) Only the folder "${name}"`;
  const recursive = `$(list-tree) "${name}" and everything under it (chmod -R)`;
  const pick = `$(checklist) Choose items inside "${name}"…`;
  const scope = await vscode.window.showQuickPick([only, recursive, pick], {
    placeHolder: `Change the permissions of which items?`,
  });
  if (scope === only || scope === recursive) {
    return {
      paths: [folder],
      recursive: scope === recursive,
      hasFolder: true,
      description:
        scope === recursive ? `${name} and everything under it` : name,
    };
  }
  if (scope !== pick) {
    return undefined;
  }
  const entries = await FS.promises.readdir(folder, { withFileTypes: true });
  const records = entries
    .filter((e) => e.isDirectory() || e.isFile())
    .map((e): [string, FileType] => [
      e.name,
      e.isDirectory() ? FileType.Directory : FileType.File,
    ]);
  records.sort(fileRecordCompare);
  const details = new Map<string, EntryDetails>();
  await readAllDetails(
    folder,
    records.map(([n]) => n),
    (n, d) => details.set(n, d),
  );
  const items = records.map(([n, type]) => {
    const d = details.get(n);
    return {
      label: `${type === FileType.Directory ? "$(folder)" : "$(file)"} ${n}`,
      description:
        d && d.mode !== undefined
          ? `${modeString(d.mode)} ${octalString(d.mode)}`
          : undefined,
      name: n,
      isFolder: type === FileType.Directory,
    };
  });
  const chosen = await vscode.window.showQuickPick(items, {
    canPickMany: true,
    placeHolder: `Check the items in ${name} to change (Space to check, Enter to accept)`,
  });
  return (
    chosen && {
      paths: chosen.map((item) => OSPath.join(folder, item.name)),
      recursive: false,
      hasFolder: chosen.some((item) => item.isFolder),
      description:
        chosen.length === 1
          ? chosen[0].name
          : `${chosen.length} items in ${name}`,
    }
  );
}

/** Ask for a mode and apply it to the targets. */
async function askAndChmod({
  paths,
  recursive,
  hasFolder,
  description,
}: PermissionTargets) {
  const st = await FS.promises.stat(paths[0]);
  const single = paths.length === 1 && !recursive;
  const now = single
    ? ` now ${modeString(st.mode)} (${octalString(st.mode)}).`
    : "";
  const input = await vscode.window.showInputBox({
    prompt:
      `Permissions of ${description}:${now} Enter octal (644) or symbolic (u+x,go-w).` +
      (single ? "" : " Use X (a+X) to set x only on folders and executables."),
    value: single ? octalString(st.mode) : "",
    validateInput: (value) => {
      const parsed = parseChmod(value, st.mode, st.isDirectory());
      if (typeof parsed === "string") {
        return parsed;
      }
      // Work out the mode from a folder that has `x`, to see if it would be lost.
      const folderMode = parseChmod(value, 0o040755, true);
      if (
        hasFolder &&
        typeof folderMode === "number" &&
        !(folderMode & 0o100)
      ) {
        return {
          message:
            "This removes x from folders, so they can no longer be opened." +
            " Use u=rwX,go=rX to set x only on folders and executables.",
          severity: InputBoxValidationSeverity.Warning,
        };
      }
      return undefined;
    },
  });
  if (input === undefined) {
    return;
  }
  if (recursive && !(await confirmChmod(paths[0], input.trim()))) {
    return;
  }
  const { changed, failed, unreadable } = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Window,
      title: `Changing permissions…`,
    },
    () => chmodAll(paths, input, recursive),
  );
  if (failed.length > 0 || unreadable.length > 0) {
    const problems: string[] = [];
    if (failed.length > 0) {
      problems.push(
        `${failed.length} could not be changed (first: ${failed[0]})`,
      );
    }
    if (unreadable.length > 0) {
      problems.push(
        `the contents of ${unreadable.length} folders could not be read` +
          ` (first: ${unreadable[0]})`,
      );
    }
    vscode.window.showErrorMessage(
      `Changed permissions of ${changed} items, but ${problems.join(", and ")}`,
    );
  } else if (!single) {
    vscode.window.showInformationMessage(
      `Changed permissions of ${changed} items`,
    );
  }
}

/** Tell how many items a `chmod -R` would change, and ask whether to do it. */
async function confirmChmod(folder: string, mode: string): Promise<boolean> {
  const { folders, files, complete } = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Window, title: "Counting files…" },
    () => countTree(folder, 5000),
  );
  const text = (count: number, what: string) =>
    `${count.toLocaleString("en-US")} ${what}${count === 1 ? "" : "s"}`;
  const total = `${complete ? "" : "at least "}${text(folders + files, "item")}`;
  const change = `$(key) Change the permissions of ${total}`;
  const choice = await vscode.window.showQuickPick(
    ["$(close) Cancel", change],
    {
      title: `chmod -R ${mode} "${OSPath.basename(folder)}"`,
      placeHolder: `${text(folders, "folder")} and ${text(files, "file")}. This can't be undone.`,
    },
  );
  return choice === change;
}
