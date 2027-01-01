import * as vscode from "vscode";
import { l10n } from "vscode";
import { countItems } from "./counts";

export enum MarkedAction {
  Copy,
  Move,
  Delete,
  Size,
  Unmark,
}

/** Ask what to do with the marked items. */
export async function chooseMarkedAction(
  names: string[],
  canMeasure: boolean,
): Promise<MarkedAction | undefined> {
  const items = countItems(names.length);
  const actions = [
    {
      label: `$(files) ${l10n.t("Copy {0} to…", items)}`,
      action: MarkedAction.Copy,
    },
    {
      label: `$(arrow-swap) ${l10n.t("Move {0} to…", items)}`,
      action: MarkedAction.Move,
    },
    {
      label: `$(trash) ${l10n.t("Delete {0}", items)}`,
      action: MarkedAction.Delete,
    },
    ...(canMeasure
      ? [
          {
            label: `$(dashboard) ${l10n.t("Calculate the total size")}`,
            action: MarkedAction.Size,
          },
        ]
      : []),
    {
      label: `$(clear-all) ${l10n.t("Unmark all")}`,
      action: MarkedAction.Unmark,
    },
  ];
  const chosen = await vscode.window.showQuickPick(actions, {
    title: l10n.t("{0} marked", items),
    placeHolder: names.join(", "),
  });
  return chosen?.action;
}

/** Ask whether to delete the marked items, with their names below the choices. */
export async function confirmDelete(names: string[]): Promise<boolean> {
  const goAhead = `$(trash) ${l10n.t("Move {0} to the trash", countItems(names.length))}`;
  const chosen = await vscode.window.showQuickPick(
    [
      { label: `$(close) ${l10n.t("Cancel")}` },
      { label: goAhead },
      {
        label: l10n.t("Marked items"),
        kind: vscode.QuickPickItemKind.Separator,
      },
      ...names.map((name) => ({ label: name })),
    ],
    { title: l10n.t("Delete {0}?", countItems(names.length)) },
  );
  return chosen?.label === goAhead;
}
