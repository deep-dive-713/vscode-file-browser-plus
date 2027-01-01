import * as vscode from "vscode";
import { l10n, QuickPickItem } from "vscode";
import { Action } from "./action";
import { alignColumns } from "./columns";

/*
 * Short English words next to the translated texts, to find them without switching the keyboard to
 * another language. They are the same in every language, so they are not translated. English texts
 * have these words already.
 */

const KEYWORDS: { [action in Action]?: string } = {
  [Action.OpenFile]: "open",
  [Action.OpenFileBeside]: "open to side",
  [Action.OpenWith]: "open with",
  [Action.CompareWith]: "compare",
  [Action.AddPlace]: "bookmark",
  [Action.CopyTo]: "copy",
  [Action.Duplicate]: "duplicate",
  [Action.MoveTo]: "move",
  [Action.RenameFile]: "rename",
  [Action.DeleteFile]: "delete",
  [Action.ChangePermissions]: "permissions",
  [Action.CopyPath]: "copy path",
  [Action.CopyRelativePath]: "copy relative path",
  [Action.RevealInOS]: "show",
  [Action.OpenTerminal]: "terminal",
  [Action.NewFile]: "new file",
  [Action.NewFolderHere]: "new folder",
  [Action.OpenFolder]: "open",
  [Action.OpenFolderInNewWindow]: "open in new window",
  [Action.AddToWorkspace]: "add to workspace",
  [Action.FolderSize]: "size",
};

export const keywordOf = (action: Action | undefined): string =>
  (action !== undefined && KEYWORDS[action]) || "";

/** Whether the texts are translated. It is not enough that VS Code is. */
export const keywordsWanted = () => l10n.bundle !== undefined;

/** Show the keyword of each item in a column after the labels, unless the texts are in English. */
export function addKeywords<T extends QuickPickItem>(
  items: T[],
  keyword: (item: T) => string,
): T[] {
  if (!keywordsWanted()) {
    return items;
  }
  const rows = items.map((item) => ({
    name: item.label.replace(/^\$\([^)]*\) /, ""),
    cells: [keyword(item)],
  }));
  const texts = alignColumns(rows, -1);
  return items.map((item, i) => ({
    ...item,
    label: item.label + texts[i].padding,
    description: texts[i].text || undefined,
  }));
}

/** Let the user choose one of `choices`, each a label and its keyword. Resolves to the label. */
export async function choose(
  choices: [label: string, keyword: string][],
  options: vscode.QuickPickOptions,
): Promise<string | undefined> {
  const items = choices.map(([label, keyword]) => ({
    label,
    keyword,
    choice: label,
  }));
  const chosen = await vscode.window.showQuickPick(
    addKeywords(items, (item) => item.keyword),
    { ...options, matchOnDescription: true },
  );
  return chosen?.choice;
}
