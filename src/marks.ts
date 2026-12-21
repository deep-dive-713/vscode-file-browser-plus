import * as vscode from "vscode";

export enum MarkedAction {
  Copy,
  Move,
  Delete,
  Size,
  Unmark,
}

export const countItems = (count: number) =>
  `${count.toLocaleString("en-US")} item${count === 1 ? "" : "s"}`;

/** Ask what to do with the marked items. */
export async function chooseMarkedAction(
  names: string[],
  canMeasure: boolean,
): Promise<MarkedAction | undefined> {
  const items = countItems(names.length);
  const actions = [
    { label: `$(files) Copy ${items} to…`, action: MarkedAction.Copy },
    { label: `$(arrow-swap) Move ${items} to…`, action: MarkedAction.Move },
    { label: `$(trash) Delete ${items}`, action: MarkedAction.Delete },
    ...(canMeasure
      ? [
          {
            label: "$(dashboard) Calculate the total size",
            action: MarkedAction.Size,
          },
        ]
      : []),
    { label: "$(clear-all) Unmark all", action: MarkedAction.Unmark },
  ];
  const chosen = await vscode.window.showQuickPick(actions, {
    title: `${items} marked`,
    placeHolder: names.join(", "),
  });
  return chosen?.action;
}

/** Ask whether to delete the marked items, with their names below the choices. */
export async function confirmDelete(names: string[]): Promise<boolean> {
  const goAhead = `$(trash) Move ${countItems(names.length)} to the trash`;
  const chosen = await vscode.window.showQuickPick(
    [
      { label: "$(close) Cancel" },
      { label: goAhead },
      { label: "Marked items", kind: vscode.QuickPickItemKind.Separator },
      ...names.map((name) => ({ label: name })),
    ],
    { title: `Delete ${countItems(names.length)}?` },
  );
  return chosen?.label === goAhead;
}
