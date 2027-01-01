import * as vscode from "vscode";
import { l10n, QuickPick, QuickPickItem } from "vscode";
import { alignColumns } from "./columns";
import { keywordsWanted } from "./keywords";

/** Put the keys in one text that breaks only between them. */
export function keyHint(...keys: string[]): string {
  return keys
    .map((key) => key.replace(/ /g, "\u00a0").replace(/\//g, "\u2060/\u2060"))
    .join(" · ");
}

/** Show the keys below the input. Returns false in versions of VS Code that can't do so. */
export function showKeys<T extends QuickPickItem>(
  picker: QuickPick<T>,
  keys: string,
): boolean {
  if (!("prompt" in picker)) {
    return false;
  }
  try {
    picker.prompt = keys;
    return true;
  } catch {
    // Some versions have it, but don't let extensions use it yet.
    return false;
  }
}

export interface Key {
  key: string;
  does: string;
  /** Shown after it when the texts are translated. */
  keyword: string;
  run: () => unknown;
}

let closeKeys: (() => void) | undefined;

export function closeKeyList() {
  closeKeys?.();
}

const setContext = (open: boolean) =>
  vscode.commands.executeCommand("setContext", "inFileBrowserPlusKeys", open);

/** List the keys one per line. Resolves to the one that the user chose to run, if any. */
export function chooseKey(keys: Key[]): Promise<Key | undefined> {
  const picker = vscode.window.createQuickPick<QuickPickItem & { key: Key }>();
  const texts = alignColumns(
    keys.map(({ key, does, keyword }) => ({
      name: key,
      cells: keywordsWanted() ? [does, keyword] : [does],
    })),
    -1,
  );
  picker.items = keys.map((key, i) => ({
    key,
    label: key.key + texts[i].padding,
    description: texts[i].text,
  }));
  picker.matchOnDescription = true;
  picker.title = l10n.t("Keys");
  picker.buttons = [vscode.QuickInputButtons.Back];
  picker.onDidTriggerButton(() => picker.hide());
  const hint = keyHint(
    l10n.t("Enter: run"),
    l10n.t("Esc or Ctrl + H: back to the files"),
  );
  if (!showKeys(picker, hint)) {
    picker.placeholder = hint;
  }
  return new Promise((resolve) => {
    const close = () => picker.hide();
    closeKeys = close;
    setContext(true);
    picker.onDidAccept(() => {
      resolve(picker.selectedItems[0]?.key);
      picker.hide();
    });
    picker.onDidHide(() => {
      if (closeKeys === close) {
        closeKeys = undefined;
        setContext(false);
      }
      resolve(undefined);
      picker.dispose();
    });
    picker.show();
  });
}
