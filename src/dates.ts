import * as vscode from "vscode";
import { l10n } from "vscode";
import { config, ConfigItem } from "./config";

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const HALF_YEAR = (365.25 / 2) * 24 * 60 * 60 * 1000;
/** As wide as a digit. */
const FIGURE_SPACE = "\u2007";

const two = (value: number, fill = "0") => String(value).padStart(2, fill);

/** The time as in `ls -l`: `Dec 21 10:30`, or `Dec 21 2025` if it is not in the last half year. */
function lsDate(time: number, now = Date.now()): string {
  const date = new Date(time);
  const day = `${MONTHS[date.getMonth()]} ${two(date.getDate(), FIGURE_SPACE)}`;
  // A clock that is a little ahead, on a file server, is no reason to show the year.
  const isRecent = time > now - HALF_YEAR && time < now + 60 * 60 * 1000;
  return isRecent
    ? `${day} ${two(date.getHours())}:${two(date.getMinutes())}`
    : `${day} ${date.getFullYear()}`;
}

const hour12 = (date: Date) => date.getHours() % 12 || 12;

const PARTS: { [part: string]: (date: Date) => string } = {
  yyyy: (date) => String(date.getFullYear()).padStart(4, "0"),
  yy: (date) => two(date.getFullYear() % 100),
  MMM: (date) => MONTHS[date.getMonth()],
  MM: (date) => two(date.getMonth() + 1),
  M: (date) => String(date.getMonth() + 1),
  dd: (date) => two(date.getDate()),
  d: (date) => String(date.getDate()),
  HH: (date) => two(date.getHours()),
  H: (date) => String(date.getHours()),
  hh: (date) => two(hour12(date)),
  h: (date) => String(hour12(date)),
  mm: (date) => two(date.getMinutes()),
  ss: (date) => two(date.getSeconds()),
  a: (date) => (date.getHours() < 12 ? "AM" : "PM"),
};
/** Quoted text, or a part. `YYYY` and `DD` are common in other tools. */
const TOKEN = /'([^']*)'|yyyy|yy|YYYY|YY|MMM|MM|M|dd|d|DD|D|HH|H|hh|h|mm|ss|a/g;
const PARTS_HELP = l10n.t(
  "yyyy, yy, MMM, MM, M, dd, d, HH, H (24 hours), hh, h, a (AM/PM), mm (minutes), ss",
);

const AUTO = "auto";

/** Whether it says more than AM or PM. `auto` does not. */
const hasParts = (format: string) =>
  [...format.matchAll(TOKEN)].some(
    ([token, quoted]) => quoted === undefined && token !== "a",
  );

function formatDate(time: number, format: string): string {
  if (!hasParts(format)) {
    return lsDate(time);
  }
  const date = new Date(time);
  return format.replace(
    TOKEN,
    (token, quoted?: string) =>
      quoted ?? PARTS[token.replace(/Y/g, "y").replace(/D/g, "d")](date),
  );
}

const currentFormat = () =>
  config<string>(ConfigItem.DateFormat)?.trim() || AUTO;

/** Writes a time in the format that is set now. */
export function dateFormatter(): (time: number) => string {
  const format = currentFormat();
  return hasParts(format)
    ? (time) => formatDate(time, format)
    : (time) => lsDate(time);
}

const PRESETS: [format: string, about: string][] = [
  ["yyyy-MM-dd HH:mm:ss", "ISO 8601"],
  ["yyyy-MM-dd HH:mm", l10n.t("ISO 8601, no seconds")],
  ["yyyy-MM-dd-HH-mm-ss", l10n.t("Hyphens only")],
  ["yyyy/MM/dd HH:mm", l10n.t("Year first, such as in Japan")],
  ["dd/MM/yyyy HH:mm", l10n.t("Day first, such as in the UK and France")],
  ["dd.MM.yyyy HH:mm", l10n.t("Day first, such as in Germany")],
  ["MM/dd/yyyy hh:mm a", l10n.t("Month first, such as in the US")],
];

async function save(format: string) {
  const settings = vscode.workspace.getConfiguration("file-browser-plus");
  const inWorkspace =
    settings.inspect(ConfigItem.DateFormat)?.workspaceValue !== undefined;
  await settings.update(
    ConfigItem.DateFormat,
    format,
    inWorkspace
      ? vscode.ConfigurationTarget.Workspace
      : vscode.ConfigurationTarget.Global,
  );
}

/** Ask for a format, showing the time now in each, and save it in the settings. */
export async function chooseDateFormat() {
  const now = Date.now();
  const current = currentFormat();
  const isPreset =
    !hasParts(current) || PRESETS.some(([format]) => format === current);
  const item = (label: string, format: string | undefined, about: string) => ({
    label,
    description: about,
    format,
  });
  const items = [
    item(
      l10n.t("{0}  or  {1}", lsDate(now), lsDate(now - 2 * HALF_YEAR)),
      AUTO,
      l10n.t(
        "Default: the year instead of the time when older than half a year",
      ),
    ),
    ...PRESETS.map(([format, about]) =>
      item(formatDate(now, format), format, `${format} · ${about}`),
    ),
    item(
      `$(edit) ${l10n.t("Custom…")}`,
      undefined,
      isPreset ? l10n.t("Type your own format") : l10n.t("Now: {0}", current),
    ),
  ];
  const selected = hasParts(current)
    ? (items.find(({ format }) => format === current) ??
      items[items.length - 1])
    : items[0];
  const picker = vscode.window.createQuickPick<(typeof items)[number]>();
  picker.title = l10n.t("Date format");
  picker.placeholder = config(ConfigItem.ShowModified)
    ? l10n.t("Choose how to show dates in the list")
    : l10n.t("Dates are off now. Turn on the setting showModified to see them");
  picker.matchOnDescription = true;
  picker.items = items;
  picker.activeItems = [selected];
  const chosen = await new Promise<(typeof items)[number] | undefined>(
    (resolve) => {
      picker.onDidAccept(() => {
        resolve(picker.selectedItems[0]);
        picker.hide();
      });
      picker.onDidHide(() => {
        resolve(undefined);
        picker.dispose();
      });
      picker.show();
    },
  );
  if (!chosen) {
    return;
  }
  const format =
    chosen.format ??
    (await vscode.window.showInputBox({
      title: l10n.t("Custom date format"),
      prompt: l10n.t("Parts: {0}", PARTS_HELP),
      value: hasParts(current) ? current : PRESETS[0][0],
      validateInput: (value) =>
        hasParts(value)
          ? {
              message: l10n.t("Example: {0}", formatDate(now, value)),
              severity: vscode.InputBoxValidationSeverity.Info,
            }
          : l10n.t("Use at least one of {0}", PARTS_HELP),
    }));
  if (format !== undefined) {
    await save(format.trim());
  }
}
