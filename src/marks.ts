import * as vscode from "vscode";
import { l10n } from "vscode";
import { countItems } from "./counts";
import { addKeywords } from "./keywords";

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
      keyword: "copy",
    },
    {
      label: `$(arrow-swap) ${l10n.t("Move {0} to…", items)}`,
      action: MarkedAction.Move,
      keyword: "move",
    },
    {
      label: `$(trash) ${l10n.t("Delete {0}", items)}`,
      action: MarkedAction.Delete,
      keyword: "delete",
    },
    ...(canMeasure
      ? [
          {
            label: `$(dashboard) ${l10n.t("Calculate the total size")}`,
            action: MarkedAction.Size,
            keyword: "size",
          },
        ]
      : []),
    {
      label: `$(clear-all) ${l10n.t("Unmark all")}`,
      action: MarkedAction.Unmark,
      keyword: "unmark",
    },
  ];
  const chosen = await vscode.window.showQuickPick(
    addKeywords(actions, ({ keyword }) => keyword),
    {
      title: l10n.t("{0} marked", items),
      placeHolder: names.join(", "),
      matchOnDescription: true,
    },
  );
  return chosen?.action;
}

/** Ask whether to delete the marked items, with their names below the choices. */
export async function confirmDelete(names: string[]): Promise<boolean> {
  const goAhead = `$(trash) ${l10n.t("Move {0} to the trash", countItems(names.length))}`;
  const choices = addKeywords(
    [
      { label: `$(close) ${l10n.t("Cancel")}`, goAhead: false },
      { label: goAhead, goAhead: true },
    ],
    (item) => (item.goAhead ? "trash" : "cancel"),
  );
  const chosen = await vscode.window.showQuickPick(
    [
      ...choices,
      {
        label: l10n.t("Marked items"),
        kind: vscode.QuickPickItemKind.Separator,
        goAhead: false,
      },
      ...names.map((name) => ({ label: name, goAhead: false })),
    ],
    {
      title: l10n.t("Delete {0}?", countItems(names.length)),
      matchOnDescription: true,
    },
  );
  return !!chosen?.goAhead;
}
