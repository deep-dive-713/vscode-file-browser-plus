import * as vscode from "vscode";
import * as OSPath from "path";
import { TextDocument, Uri } from "vscode";

/** A new file that waits for its folder to be chosen. */
export interface Saving {
  document: TextDocument;
  /** The suggested name. */
  name: string;
}

export function savingOf(document: TextDocument): Saving {
  const name = OSPath.posix.basename(document.uri.path);
  return {
    document,
    name: OSPath.extname(name) ? name : name + extensionOf(document),
  };
}

/** The usual file extension of the document's language, such as `.py`. */
function extensionOf({ languageId }: TextDocument): string {
  // Several may add to a language. The one that defines it has the longest list.
  let longest: string[] = languageId === "plaintext" ? [".txt"] : [];
  for (const extension of vscode.extensions.all) {
    const languages = extension.packageJSON.contributes?.languages;
    for (const language of Array.isArray(languages) ? languages : []) {
      if (
        language.id === languageId &&
        language.extensions?.length > longest.length
      ) {
        longest = language.extensions;
      }
    }
  }
  return longest[0] ?? "";
}

async function encode(
  text: string,
  document: TextDocument,
): Promise<Uint8Array> {
  // Since VS Code 1.100. Before, the encoding is not known.
  const { encode } = vscode.workspace as unknown as {
    encode?: (
      text: string,
      options: { encoding: string },
    ) => Thenable<Uint8Array>;
  };
  const { encoding } = document as unknown as { encoding?: string };
  return encode && encoding
    ? encode(text, { encoding })
    : Buffer.from(text, "utf8");
}

/** Write the new file to `target`, where nothing exists, and show that file in its place. */
export async function saveTo(document: TextDocument, target: Uri) {
  const text = document.getText();
  await vscode.workspace.fs.writeFile(target, await encode(text, document));

  const shown = vscode.window.visibleTextEditors.find(
    (editor) => editor.document === document,
  );
  const editor = await vscode.window.showTextDocument(
    document,
    shown?.viewColumn,
  );
  const { selection, viewColumn } = editor;
  // Keep the unsaved one if it was changed in the meantime.
  if (
    vscode.window.activeTextEditor?.document === document &&
    document.isUntitled &&
    document.getText() === text
  ) {
    await vscode.commands.executeCommand(
      "workbench.action.revertAndCloseActiveEditor",
    );
  }
  await vscode.window.showTextDocument(target, {
    selection,
    viewColumn,
    preview: false,
  });
}
