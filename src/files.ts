import * as vscode from "vscode";
import { FileStat, FileType, Uri } from "vscode";
import { countItems } from "./marks";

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
  items: { uri: Uri; what: string; recursive: boolean }[],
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
    const what =
      left.length === 1 ? `the ${left[0].what}` : countItems(left.length);
    const them = left.length === 1 ? "it" : "them";
    const forever = `$(warning) Delete ${what} permanently`;
    const result = await vscode.window.showQuickPick(
      ["$(close) Cancel", forever],
      {
        title: `Can't move ${them} to the trash. Delete ${them} permanently? This can't be undone.`,
        placeHolder: reason,
      },
    );
    if (result !== forever) {
      return;
    }
  }
  for (const { uri, what, recursive } of left) {
    try {
      await vscode.workspace.fs.delete(uri, { recursive, useTrash: false });
    } catch (error) {
      vscode.window.showErrorMessage(
        `Failed to delete ${what}: ${errorMessage(error)}`,
      );
    }
  }
}
