import * as vscode from "vscode";
import * as FS from "fs";
import * as OSPath from "path";
import { l10n, Uri } from "vscode";
import { choose } from "./keywords";

/** A file or folder waiting to be copied or moved to a folder that is yet to be chosen. */
export interface Transfer {
  source: Uri;
  name: string;
  isDirectory: boolean;
  move: boolean;
}

/** What the user chose for one of several items instead of a name: leave it, or stop. */
export const SKIP = Symbol("skip");
export const STOP = Symbol("stop");

/**
 * Copy or move the item into `folder`, asking what to do when the name is taken. Returns its
 * name there, or undefined when it was cancelled or failed (after a message). If it is one of
 * `several`, the user can also skip it or stop.
 */
export async function runTransfer(
  transfer: Transfer,
  folder: Uri,
  several = false,
): Promise<string | typeof SKIP | typeof STOP | undefined> {
  const { source, move, isDirectory: isFolder } = transfer;
  const from = await location(source);
  let name = transfer.name;
  let target = Uri.joinPath(folder, name);
  if (isFolder && isSameOrInside(await parentLocation(target), from)) {
    vscode.window.showErrorMessage(
      move
        ? l10n.t('Can\'t move the folder "{0}" into itself', name)
        : l10n.t('Can\'t copy the folder "{0}" into itself', name),
    );
    return undefined;
  }
  if (move && (await location(target)) === from) {
    vscode.window.showInformationMessage(
      l10n.t('"{0}" is already in this folder', name),
    );
    return undefined;
  }

  let replace = false;
  while (!replace && (await exists(target))) {
    // Replacing the item itself, or a folder that contains it, would destroy it.
    const canReplace = !isSameOrInside(from, await location(target));
    const rename = `$(edit) ${l10n.t("Use another name…")}`;
    const replaceIt = (await isDirectory(target))
      ? l10n.t("Overwrite: replace the existing folder and everything in it")
      : l10n.t("Overwrite the existing file");
    const overwrite = `$(warning) ${replaceIt}`;
    const skip = `$(debug-step-over) ${l10n.t("Skip this one")}`;
    const cancel = `$(close) ${several ? l10n.t("Stop here") : l10n.t("Cancel")}`;
    const choice = await choose(
      [
        [rename, "another name"],
        ...(canReplace ? [[overwrite, "overwrite"] as [string, string]] : []),
        ...(several ? [[skip, "skip"] as [string, string]] : []),
        [cancel, several ? "stop" : "cancel"],
      ],
      { title: l10n.t('"{0}" already exists in {1}', name, folder.fsPath) },
    );
    if (choice === overwrite) {
      replace = true;
    } else if (choice === rename) {
      const newName = await askName(folder, name, isFolder);
      if (newName === undefined) {
        return several ? STOP : undefined;
      }
      name = newName;
      target = Uri.joinPath(folder, name);
    } else if (choice === skip) {
      return SKIP;
    } else {
      return several ? STOP : undefined;
    }
  }

  return (await performWithProgress(transfer, target, replace))
    ? name
    : undefined;
}

/** Copy the item under a new name in its own folder. Returns the name as `runTransfer` does. */
export async function duplicate(
  item: Omit<Transfer, "move">,
): Promise<string | undefined> {
  const folder = Uri.joinPath(item.source, "..");
  const name = await askName(folder, item.name, item.isDirectory);
  if (name === undefined) {
    return undefined;
  }
  const target = Uri.joinPath(folder, name);
  return (await performWithProgress({ ...item, move: false }, target, false))
    ? name
    : undefined;
}

/** Returns false, after a message, when it failed. */
async function performWithProgress(
  { source, name, move }: Transfer,
  target: Uri,
  replace: boolean,
): Promise<boolean> {
  try {
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: move
          ? l10n.t('Moving "{0}"…', name)
          : l10n.t('Copying "{0}"…', name),
      },
      () => perform(source, target, move, replace),
    );
    return true;
  } catch (error) {
    vscode.window.showErrorMessage(
      move
        ? l10n.t('Failed to move "{0}": {1}', name, reason(error))
        : l10n.t('Failed to copy "{0}": {1}', name, reason(error)),
    );
    return false;
  }
}

/** Copy or move, keeping an existing target aside until that has succeeded. */
async function perform(
  source: Uri,
  target: Uri,
  move: boolean,
  replace: boolean,
) {
  const fs = vscode.workspace.fs;
  const backupName = `.${OSPath.posix.basename(target.path)}.backup-${Date.now()}`;
  const backup = replace ? Uri.joinPath(target, "..", backupName) : undefined;
  const kept = backup
    ? ` ${l10n.t('What was there before is kept as "{0}".', backup.fsPath)}`
    : "";
  if (backup) {
    await fs.rename(target, backup, { overwrite: false });
  }
  try {
    if (
      move &&
      (source.scheme !== "file" || (await onSameDisk(source, target)))
    ) {
      if (!(await renameInVsCode(source, target))) {
        throw new Error(l10n.t("VS Code could not move it"));
      }
    } else if (source.scheme === "file") {
      await (move ? moveOnDisk : copyOnDisk)(source.fsPath, target.fsPath);
    } else {
      await fs.copy(source, target, { overwrite: false });
    }
  } catch (error) {
    if (await exists(target)) {
      // What was moved may be only in the target by now, so don't clean it up.
      throw new Error(
        l10n.t(
          '{0}. Compare "{1}" with the original.',
          reason(error),
          target.fsPath,
        ) + kept,
      );
    }
    if (backup) {
      await fs
        .rename(backup, target, { overwrite: false })
        .then(undefined, () => {
          throw new Error(`${reason(error)}.${kept}`);
        });
    }
    throw error;
  }
  if (backup) {
    await fs
      .delete(backup, { recursive: true, useTrash: false })
      .then(undefined, () => {
        vscode.window.showWarningMessage(
          l10n.t(
            'The replaced item could not be deleted and is left as "{0}"',
            backup.fsPath,
          ),
        );
      });
  }
}

/**
 * Rename or move through VS Code, so that open editors follow, and so that extensions such as
 * the one for TypeScript can offer to update imports, as after a move in the Explorer.
 */
export async function renameInVsCode(
  source: Uri,
  target: Uri,
): Promise<boolean> {
  const edit = new vscode.WorkspaceEdit();
  edit.renameFile(source, target, { overwrite: false });
  return vscode.workspace.applyEdit(edit);
}

/** Whether a move is a rename on one disk, which keeps links and the like as they are. */
async function onSameDisk(source: Uri, target: Uri): Promise<boolean> {
  const from = await FS.promises.lstat(source.fsPath);
  const to = await FS.promises.stat(OSPath.dirname(target.fsPath));
  return from.dev === to.dev;
}

/**
 * Copy a file, link or folder to a path where nothing exists. Unlike `workspace.fs.copy`, this
 * copies symbolic links as links, not what they point to. An incomplete copy is removed.
 */
async function copyOnDisk(source: string, target: string) {
  try {
    await copyTree(source, target, false);
  } catch (error) {
    await FS.promises
      .rm(target, { recursive: true, force: true })
      .catch(() => {});
    throw error;
  }
}

async function moveOnDisk(source: string, target: string) {
  try {
    await FS.promises.rename(source, target);
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") {
      throw error;
    }
  }
  // Between disks: delete the original only once all of it has been copied.
  try {
    await copyTree(source, target, true);
  } catch (error) {
    await FS.promises
      .rm(target, { recursive: true, force: true })
      .catch(() => {});
    throw error;
  }
  await FS.promises.rm(source, { recursive: true }).catch((error) => {
    throw new Error(
      l10n.t(
        "Copied, but the original could not be deleted: {0}",
        reason(error),
      ),
    );
  });
}

/** With `exact`, also keep the times and the setuid, setgid and sticky bits. */
async function copyTree(source: string, target: string, exact: boolean) {
  const st = await FS.promises.lstat(source);
  if (st.isSymbolicLink()) {
    const isFolder = await FS.promises.stat(source).then(
      (to) => to.isDirectory(),
      () => false,
    );
    // The type matters only on Windows, where a junction needs no special rights.
    const link = await FS.promises.readlink(source);
    await FS.promises.symlink(link, target, isFolder ? "junction" : "file");
    return;
  }
  if (st.isDirectory()) {
    await FS.promises.mkdir(target);
    for (const name of await FS.promises.readdir(source)) {
      await copyTree(
        OSPath.join(source, name),
        OSPath.join(target, name),
        exact,
      );
    }
  } else if (st.isFile()) {
    await FS.promises.copyFile(source, target, FS.constants.COPYFILE_EXCL);
  } else {
    throw new Error(l10n.t('"{0}" is not a file, folder or link', source));
  }
  if (exact) {
    await FS.promises.utimes(target, st.atime, st.mtime);
  }
  // Last, as the folder may be read-only.
  await FS.promises.chmod(target, st.mode & (exact ? 0o7777 : 0o777));
}

/** Ask for a name that is not taken in `folder`, suggesting one that is like `name`. */
export async function askName(
  folder: Uri,
  name: string,
  isFolder: boolean,
  /** Suggest `name` itself if it is free. */
  sameName = false,
): Promise<string | undefined> {
  const extension = isFolder ? "" : OSPath.extname(name);
  const stem = name.slice(0, name.length - extension.length);
  let suggestion = sameName ? name : `${stem}_copy${extension}`;
  for (let i = 2; await exists(Uri.joinPath(folder, suggestion)); i++) {
    suggestion = `${stem}${sameName ? "_" : "_copy"}${i}${extension}`;
  }
  const result = await vscode.window.showInputBox({
    prompt: sameName
      ? l10n.t("File name in {0}", folder.fsPath)
      : l10n.t("New name in {0}", folder.fsPath),
    value: suggestion,
    valueSelection: [0, suggestion.length - extension.length],
    validateInput: async (value) => {
      const text = value.trim();
      if (["", ".", ".."].includes(text) || /[\\/]/.test(text)) {
        return l10n.t("Enter a name without /");
      }
      const taken = await exists(Uri.joinPath(folder, text));
      return taken ? l10n.t('"{0}" already exists', text) : undefined;
    },
  });
  return result?.trim();
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function exists(uri: Uri): Promise<boolean> {
  if (uri.scheme === "file") {
    // `lstat` also finds a link that points nowhere.
    return FS.promises.lstat(uri.fsPath).then(
      () => true,
      (error) => error.code !== "ENOENT",
    );
  }
  return vscode.workspace.fs.stat(uri).then(
    () => true,
    () => false,
  );
}

async function isDirectory(uri: Uri): Promise<boolean> {
  return vscode.workspace.fs.stat(uri).then(
    (stat) => (stat.type & vscode.FileType.Directory) !== 0,
    () => false,
  );
}

/**
 * A string that is the same for two URIs of the same item, also when a folder above it is
 * reached through a link.
 */
async function location(uri: Uri): Promise<string> {
  if (uri.scheme !== "file") {
    return uri.toString();
  }
  const parent = await parentLocation(uri);
  const name = OSPath.basename(uri.fsPath);
  return `${parent}${parent.endsWith("/") ? "" : "/"}${ignoreCase ? name.toLowerCase() : name}`;
}

/** The `location` of the folder that the item is in. */
async function parentLocation(uri: Uri): Promise<string> {
  if (uri.scheme !== "file") {
    return Uri.joinPath(uri, "..").toString();
  }
  const parent = OSPath.dirname(uri.fsPath);
  const path = await FS.promises.realpath(parent).catch(() => parent);
  return (ignoreCase ? path.toLowerCase() : path).split(OSPath.sep).join("/");
}

const ignoreCase =
  process.platform === "win32" || process.platform === "darwin";

function isSameOrInside(path: string, folder: string): boolean {
  return (
    path === folder ||
    path.startsWith(folder.endsWith("/") ? folder : `${folder}/`)
  );
}
