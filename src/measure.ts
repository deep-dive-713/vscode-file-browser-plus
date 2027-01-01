import * as vscode from "vscode";
import { randomBytes } from "crypto";
import { CharWidths, FontWidths, MEASURED, setCharWidths } from "./columns";

const STORAGE_KEY = "charWidths";
/** Change this when the measured characters or the way to measure them change. */
const VERSION = 2;
const TIMEOUT_MS = 5000;

interface Saved extends CharWidths {
  version: number;
  language: string;
}

let tried = false;

/**
 * Use the saved character widths of this screen, or measure them if there are none. Only a webview
 * can do so, as the extension may run on another computer than the one that draws the list. Its tab
 * shows up for a moment. Resolves to whether the widths changed.
 */
export async function loadCharWidths(
  context: vscode.ExtensionContext,
  again = false,
): Promise<boolean> {
  if (!again) {
    if (tried) {
      return false;
    }
    tried = true;
    const saved = context.globalState.get<Saved>(STORAGE_KEY);
    if (saved?.version === VERSION && saved.language === vscode.env.language) {
      setCharWidths(saved);
      return true;
    }
  }
  return measure(context);
}

async function measure(context: vscode.ExtensionContext): Promise<boolean> {
  const widths = await measureInWebview();
  if (!widths) {
    return false;
  }
  setCharWidths(widths);
  const saved: Saved = {
    ...widths,
    version: VERSION,
    language: vscode.env.language,
  };
  await context.globalState.update(STORAGE_KEY, saved);
  return true;
}

function measureInWebview(): Promise<CharWidths | undefined> {
  return new Promise((resolve) => {
    const panel = vscode.window.createWebviewPanel(
      "file-browser-plus.measure",
      "File Browser Plus",
      { viewColumn: vscode.ViewColumn.Active, preserveFocus: true },
      { enableScripts: true, localResourceRoots: [] },
    );
    const timer = setTimeout(() => panel.dispose(), TIMEOUT_MS);
    panel.onDidDispose(() => {
      clearTimeout(timer);
      resolve(undefined);
    });
    panel.webview.onDidReceiveMessage((message) => {
      resolve(isCharWidths(message) ? message : undefined);
      panel.dispose();
    });
    panel.webview.html = page();
  });
}

function isCharWidths(
  message: Partial<CharWidths> | undefined,
): message is CharWidths {
  const isWidth = (width: unknown) =>
    Number.isFinite(width) && Math.abs(Number(width)) < 10000;
  return [message?.name, message?.description].every(
    (widths?: Partial<FontWidths>) =>
      Array.isArray(widths?.chars) &&
      widths.chars.length === MEASURED.length &&
      widths.chars.every((width) => isWidth(width) && width >= 0) &&
      widths.chars[0] > 0 &&
      Object.values(widths.pairs ?? {}).every(isWidth),
  );
}

/** The fonts that VS Code adds for the languages whose characters the main font doesn't have. */
const languageFonts: { [os: string]: { [language: string]: string } } = {
  windows: {
    "zh-cn": '"Microsoft YaHei"',
    "zh-tw": '"Microsoft Jhenghei"',
    ja: '"Yu Gothic UI", "Meiryo UI"',
    ko: '"Malgun Gothic", "Dotom"',
  },
  mac: {
    "zh-cn": '"PingFang SC", "Hiragino Sans GB"',
    "zh-tw": '"PingFang TC"',
    ja: '"Hiragino Kaku Gothic Pro"',
    ko: '"Apple SD Gothic Neo", "Nanum Gothic", "AppleGothic"',
  },
  linux: {
    "zh-cn": '"Source Han Sans SC", "Source Han Sans CN", "Source Han Sans"',
    "zh-tw": '"Source Han Sans TC", "Source Han Sans TW", "Source Han Sans"',
    ja: '"Source Han Sans J", "Source Han Sans JP", "Source Han Sans"',
    ko: '"Source Han Sans K", "Source Han Sans JR", "Source Han Sans", "UnDotum"',
  },
};

/**
 * The pairs of other characters than ASCII in the translated texts. Some fonts move kana closer
 * together, too, and there are too many pairs to measure them all.
 */
function translatedPairs(): string[] {
  const pairs = new Set<string>();
  for (const text of Object.values(vscode.l10n.bundle ?? {})) {
    for (const [first, second] of text.matchAll(
      /[^\0-\x7f](?=([^\0-\x7f]))/gu,
    )) {
      pairs.add(first + second);
    }
  }
  return [...pairs];
}

/** Measures at the real sizes, as some systems round the widths to whole pixels. */
function page(): string {
  const nonce = randomBytes(16).toString("hex");
  const language = vscode.env.language.toLowerCase();
  const lang = { "zh-cn": "zh-Hans", "zh-tw": "zh-Hant" }[language] ?? language;
  const extra = Object.fromEntries(
    Object.entries(languageFonts).map(([os, fonts]) => [
      os,
      fonts[language] ?? "",
    ]),
  );
  return `<!DOCTYPE html>
<html lang="${lang.replace(/[^\w-]/g, "")}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy"
    content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'">
<style>div { position: absolute; visibility: hidden; white-space: pre; }</style>
</head>
<body>
<script nonce="${nonce}">
const api = acquireVsCodeApi();
const codes = ${JSON.stringify(MEASURED)};
const extra = ${JSON.stringify(extra)};
const translated = ${JSON.stringify(translatedPairs())};
const main = getComputedStyle(document.documentElement).getPropertyValue("--vscode-font-family");
const os = /Segoe/.test(main) ? "windows" : /-apple-system/.test(main) ? "mac" : "linux";
const fonts = main.replace(/,?\\s*sans-serif\\s*$/, "");
const family = [fonts, extra[os], "sans-serif"].filter((font) => font).join(", ");
function measure(size) {
    const box = document.createElement("div");
    box.style.fontFamily = family;
    box.style.fontSize = size + "px";
    const show = (text) => {
        const span = document.createElement("span");
        span.style.display = "inline-block";
        span.textContent = text;
        box.append(span);
        return span;
    };
    const spans = codes.map((code) => show(String.fromCodePoint(code)));
    // Not in the canvas, which may not move kana closer together as the list does.
    const shownPairs = translated.map((pair) => [pair, [pair, ...pair].map(show)]);
    document.body.append(box);
    const inThousandths = (pixels) => Math.round((pixels / size) * 1000);
    const chars = spans.map((span) => inThousandths(span.getBoundingClientRect().width));
    const pairs = {};
    for (const [pair, shown] of shownPairs) {
        const [both, a, b] = shown.map((span) => span.getBoundingClientRect().width);
        const difference = inThousandths(both - a - b);
        // Smaller ones come from rounding.
        if (Math.abs(difference) > 3) {
            pairs[pair] = difference;
        }
    }
    box.remove();

    const context = document.createElement("canvas").getContext("2d");
    context.font = size + "px " + family;
    const width = (text) => context.measureText(text).width;
    const ascii = codes.filter((code) => code < 0x7f).map((code) => String.fromCharCode(code));
    const alone = ascii.map(width);
    ascii.forEach((a, i) =>
        ascii.forEach((b, j) => {
            const difference = inThousandths(width(a + b) - alone[i] - alone[j]);
            if (difference !== 0) {
                pairs[a + b] = difference;
            }
        }),
    );
    return { chars, pairs };
}
document.fonts.ready.then(() => {
    api.postMessage({ name: measure(13), description: measure(11.7) });
});
</script>
</body>
</html>`;
}
