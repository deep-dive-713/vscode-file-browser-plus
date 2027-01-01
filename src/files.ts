import * as vscode from "vscode";
import { FileStat, FileType, l10n, Uri } from "vscode";
import { countItems } from "./counts";
import { choose } from "./keywords";

export const isFolder = (stat: FileStat | undefined): boolean =>
  !!stat && (stat.type & FileType.Directory) !== 0;

export const isFile = (stat: FileStat | undefined): boolean =>
  !!stat && (stat.type & FileType.File) !== 0;

/** Fails when the reason is another one than that nothing exists there. */
export async function statIfExists(
  uri: Uri,
): Promise<vscode.FileStat | undefined> {
  try {
    return await vscode.workspace.fs.stat(uri);
  } catch (error) {
    if (
      error instanceof vscode.FileSystemError &&
      error.code === "FileNotFound"
    ) {
      return undefined;
    }
    throw error;
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Move to the trash. Where there is none, such as over SSH, ask before deleting for good. */
export async function deleteItems(
  items: { uri: Uri; name: string; recursive: boolean }[],
) {
  const left: typeof items = [];
  let reason = "";
  for (const item of items) {
    const { uri, recursive } = item;
    try {
      await vscode.workspace.fs.delete(uri, { recursive, useTrash: true });
    } catch (error) {
      left.push(item);
      reason ||= errorMessage(error);
    }
  }
  if (left.length > 0) {
    const [{ name, recursive }] = left;
    const isOne = left.length === 1;
    const deleteThem = !isOne
      ? l10n.t("Delete {0} permanently", countItems(left.length))
      : recursive
        ? l10n.t('Delete the folder "{0}" permanently', name)
        : l10n.t('Delete the file "{0}" permanently', name);
    const forever = `$(warning) ${deleteThem}`;
    const result = await choose(
      [
        [`$(close) ${l10n.t("Cancel")}`, "cancel"],
        [forever, "delete permanently"],
      ],
      {
        title: isOne
          ? l10n.t(
              "Can't move it to the trash. Delete it permanently? This can't be undone.",
            )
          : l10n.t(
              "Can't move them to the trash. Delete them permanently? This can't be undone.",
            ),
        placeHolder: reason,
      },
    );
    if (result !== forever) {
      return;
    }
  }
  for (const { uri, name, recursive } of left) {
    try {
      await vscode.workspace.fs.delete(uri, { recursive, useTrash: false });
    } catch (error) {
      vscode.window.showErrorMessage(
        recursive
          ? l10n.t(
              'Failed to delete folder "{0}": {1}',
              name,
              errorMessage(error),
            )
          : l10n.t(
              'Failed to delete file "{0}": {1}',
              name,
              errorMessage(error),
            ),
      );
    }
  }
}
