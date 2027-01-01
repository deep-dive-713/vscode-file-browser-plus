import * as FS from "fs";
import * as OSPath from "path";
import * as vscode from "vscode";
import { FileType, InputBoxValidationSeverity, l10n } from "vscode";
import { countFiles, countFolders, countItems } from "./counts";
import { fileRecordCompare } from "./fileitem";
import { choose } from "./keywords";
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
      l10n.t("Can't change permissions: {0}", errorMessage(error)),
    );
  }
}

/** ` (now rwxr-xr-x 755)` for `path`, or an empty string. */
export async function modeHint(path: string): Promise<string> {
  // Follow a symbolic link, because changing its permissions changes the target.
  const st = await FS.promises.stat(path).catch(() => undefined);
  return st
    ? ` ${l10n.t("(now {0} {1})", modeString(st.mode), octalString(st.mode))}`
    : "";
}

/** Ask which items of a folder to change. Returns undefined when cancelled. */
async function choosePermissionTargets(
  folder: string,
): Promise<PermissionTargets | undefined> {
  const name = OSPath.basename(folder);
  const only = `$(folder) ${l10n.t('Only the folder "{0}"', name)}`;
  const recursive = `$(list-tree) ${l10n.t('"{0}" and everything under it (chmod -R)', name)}`;
  const pick = `$(checklist) ${l10n.t('Choose items inside "{0}"…', name)}`;
  const scope = await choose(
    [
      [only, "only"],
      [recursive, "everything"],
      [pick, "choose"],
    ],
    { placeHolder: l10n.t("Change the permissions of which items?") },
  );
  if (scope === only || scope === recursive) {
    return {
      paths: [folder],
      recursive: scope === recursive,
      hasFolder: true,
      description:
        scope === recursive
          ? l10n.t("{0} and everything under it", name)
          : name,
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
    placeHolder: l10n.t(
      "Check the items in {0} to change (Space to check, Enter to accept)",
      name,
    ),
  });
  return (
    chosen && {
      paths: chosen.map((item) => OSPath.join(folder, item.name)),
      recursive: false,
      hasFolder: chosen.some((item) => item.isFolder),
      description:
        chosen.length === 1
          ? chosen[0].name
          : l10n.t("{0} items in {1}", chosen.length, name),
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
  const input = await vscode.window.showInputBox({
    prompt: single
      ? l10n.t(
          "Permissions of {0}: now {1} ({2}). Enter octal (644) or symbolic (u+x,go-w).",
          description,
          modeString(st.mode),
          octalString(st.mode),
        )
      : l10n.t(
          "Permissions of {0}: Enter octal (644) or symbolic (u+x,go-w). Use X (a+X) to set x only on folders and executables.",
          description,
        ),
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
          message: l10n.t(
            "This removes x from folders, so they can no longer be opened. Use u=rwX,go=rX to set x only on folders and executables.",
          ),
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
      title: l10n.t("Changing permissions…"),
    },
    () => chmodAll(paths, input, recursive),
  );
  if (failed.length > 0 || unreadable.length > 0) {
    const problems: string[] = [];
    if (failed.length > 0) {
      problems.push(
        l10n.t(
          "{0} could not be changed (first: {1})",
          failed.length,
          failed[0],
        ),
      );
    }
    if (unreadable.length > 0) {
      problems.push(
        l10n.t(
          "the contents of {0} folders could not be read (first: {1})",
          unreadable.length,
          unreadable[0],
        ),
      );
    }
    vscode.window.showErrorMessage(
      l10n.t(
        "Changed permissions of {0} items, but {1}",
        changed,
        problems.join(l10n.t(", and ")),
      ),
    );
  } else if (!single) {
    vscode.window.showInformationMessage(
      l10n.t("Changed permissions of {0} items", changed),
    );
  }
}

/** Tell how many items a `chmod -R` would change, and ask whether to do it. */
async function confirmChmod(folder: string, mode: string): Promise<boolean> {
  const { folders, files, complete } = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Window,
      title: l10n.t("Counting files…"),
    },
    () => countTree(folder, 5000),
  );
  const items = countItems(folders + files);
  const total = complete ? items : l10n.t("at least {0}", items);
  const change = `$(key) ${l10n.t("Change the permissions of {0}", total)}`;
  const choice = await choose(
    [
      [`$(close) ${l10n.t("Cancel")}`, "cancel"],
      [change, "change"],
    ],
    {
      title: `chmod -R ${mode} "${OSPath.basename(folder)}"`,
      placeHolder: l10n.t(
        "{0} and {1}. This can't be undone.",
        countFolders(folders),
        countFiles(files),
      ),
    },
  );
  return choice === change;
}
