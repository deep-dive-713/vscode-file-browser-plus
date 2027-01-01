import { env } from "vscode";

/*
 * Line up columns in a list that VS Code draws in a proportional font. An extension can't choose
 * the font, so this adds up the widths of the characters and fills the gaps with spaces.
 *
 * The widths are measured on the screen, see `measure.ts`. Until then, or if that fails, those of
 * Segoe UI are used, the font of VS Code on Windows. They are in thousandths of the font size.
 */

/** From U+0020 to U+007E. */
// prettier-ignore
const ascii = [
    274, 284, 392, 591, 539, 818, 800, 230, 302, 302, 417, 684, 217, 400, 217, 390, 539, 539, 539,
    539, 539, 539, 539, 539, 539, 539, 217, 217, 684, 684, 684, 448, 955, 645, 573, 619, 701, 506,
    488, 686, 710, 266, 357, 580, 471, 898, 748, 754, 560, 754, 598, 531, 524, 687, 621, 934, 590,
    553, 570, 302, 379, 302, 684, 415, 268, 509, 588, 462, 589, 523, 313, 589, 566, 242, 242, 497,
    242, 861, 566, 586, 588, 589, 348, 424, 339, 566, 479, 723, 459, 484, 452, 302, 239, 302, 684,
];

/** Hiragana and katakana, from U+3041 to U+30FF, in the font of the Japanese VS Code. */
// prettier-ignore
const kana = [
    689, 816, 660, 816, 518, 660, 629, 785, 660, 806, 816, 836, 754, 811, 600, 657, 783, 825, 652,
    725, 674, 749, 698, 710, 814, 826, 848, 855, 746, 787, 785, 785, 747, 762, 629, 785, 816, 748,
    802, 715, 722, 855, 780, 848, 877, 816, 855, 864, 864, 816, 842, 842, 816, 826, 826, 816, 816,
    816, 855, 862, 862, 754, 887, 816, 816, 762, 691, 848, 704, 855, 598, 754, 711, 685, 762, 887,
    762, 691, 859, 855, 855, 754, 816, 767, 672, 676, 646, 646, 0, 0, 500, 500, 616, 631, 1000,
    1000, 610, 776, 591, 710, 619, 742, 598, 750, 681, 766, 735, 801, 750, 809, 750, 784, 764, 798,
    695, 749, 816, 832, 800, 812, 760, 786, 816, 825, 720, 750, 750, 783, 750, 770, 665, 746, 749,
    750, 785, 690, 705, 760, 746, 733, 830, 650, 781, 810, 808, 680, 706, 712, 686, 741, 762, 816,
    828, 825, 816, 839, 843, 754, 616, 776, 705, 744, 684, 816, 647, 816, 616, 679, 691, 700, 826,
    716, 723, 606, 744, 816, 816, 707, 746, 765, 620, 670, 774, 884, 965, 737, 500, 643, 600, 650,
    1000,
];

const SPACE = " ";
const ELLIPSIS = "…";
/** The thinnest space. */
const HAIR_SPACE = "\u200a";
/** The description is drawn smaller than the name. */
const DESCRIPTION_SCALE = 0.9;
/** Longer names go on in a second line, so that the columns stay in place. */
const MAX_NAME_WIDTH = 24000;
const GAP = 900;
/** About as much of a name as VS Code shows next to the buttons, in a window that is not narrow. */
const MAX_VISIBLE_WIDTH = 39000;
/** Where the rest of a longer name starts, with some characters shown twice to be safe. */
const REST_START = 34000;
/** Names with fewer characters fit, whatever the characters are. */
const MIN_LONG_LENGTH = 28;

/** Characters of which one stands for all of its kind. */
const IDEOGRAPH = 0x6f22;
const HANGUL = 0xd55c;
const EMOJI = 0x1f600;

/** The characters to measure: alphabets, punctuation, arrows, kana, and full and half width. */
export const MEASURED: number[] = [
  [0x20, 0x7e],
  [0xa0, 0x52f],
  [0x2000, 0x206f],
  [0x2100, 0x22ff],
  [0x3000, 0x30ff],
  [0xff00, 0xffef],
  [IDEOGRAPH, IDEOGRAPH],
  [HANGUL, HANGUL],
  [EMOJI, EMOJI],
].flatMap(([first, last]) =>
  Array.from({ length: last - first + 1 }, (_, i) => first + i),
);

export interface FontWidths {
  /** The widths of the `MEASURED` characters. */
  chars: number[];
  /** How much closer together or further apart two characters are, if they are. */
  pairs: { [pair: string]: number };
}

/** The widths in the sizes of the name and of the description. */
export interface CharWidths {
  name: FontWidths;
  description: FontWidths;
}
type Size = keyof CharWidths;

const ASCII_END = 0x80;
/** The measured widths of ASCII characters and of their pairs, for speed. */
interface AsciiWidths {
  chars: Float64Array;
  pairs: Float64Array;
}
let asciiWidths: { [size in Size]: AsciiWidths } | undefined;

let measured:
  | {
      [size in Size]: {
        chars: Map<number, number>;
        pairs: Map<string, number>;
      };
    }
  | undefined;

export function setCharWidths(widths: CharWidths) {
  const toMaps = ({ chars, pairs }: FontWidths) => ({
    chars: new Map(MEASURED.map((code, i) => [code, chars[i]])),
    pairs: new Map(Object.entries(pairs)),
  });
  measured = {
    name: toMaps(widths.name),
    description: toMaps(widths.description),
  };
  const toArrays = (font: FontWidths): AsciiWidths => {
    const chars = new Float64Array(ASCII_END);
    const pairs = new Float64Array(ASCII_END * ASCII_END);
    MEASURED.forEach((code, i) => {
      if (code < ASCII_END) {
        chars[code] = font.chars[i];
      }
    });
    for (const [pair, width] of Object.entries(font.pairs)) {
      const [first, second] = [pair.charCodeAt(0), pair.charCodeAt(1)];
      if (first < ASCII_END && second < ASCII_END) {
        pairs[first * ASCII_END + second] = width;
      }
    }
    return { chars, pairs };
  };
  asciiWidths = {
    name: toArrays(widths.name),
    description: toArrays(widths.description),
  };
}

/** `textWidth()` for text of measured ASCII characters only, or undefined for other text. */
function asciiWidth(text: string, size: Size): number | undefined {
  const widths = asciiWidths?.[size];
  if (!widths) {
    return undefined;
  }
  let width = 0;
  let previous = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) {
      return undefined;
    }
    width += widths.chars[code] + widths.pairs[previous * ASCII_END + code];
    previous = code;
  }
  return width;
}

function charWidth(char: string, size: Size): number {
  const code = char.codePointAt(0) ?? 0;
  if (/\p{Mark}|\p{Cf}/u.test(char)) {
    return 0;
  }
  const widths = measured?.[size].chars;
  const width = widths?.get(code);
  if (width !== undefined) {
    return width;
  }
  if (/\p{Extended_Pictographic}/u.test(char) && code > 0xffff) {
    return widths?.get(EMOJI) ?? 1373;
  }
  if (code >= 0xac00 && code <= 0xd7a3) {
    return widths?.get(HANGUL) ?? 920;
  }
  if (code >= 0x20 && code < 0x7f) {
    return ascii[code - 0x20];
  }
  if (code >= 0x3041 && code <= 0x30ff && env.language === "ja") {
    return kana[code - 0x3041];
  }
  if (char === HAIR_SPACE) {
    return 125;
  }
  if (code >= 0xff61 && code <= 0xff9f) {
    return 500; // half-width katakana
  }
  return code >= 0x2e80 ? (widths?.get(IDEOGRAPH) ?? 1000) : 550;
}

function textWidth(text: string, size: Size): number {
  const ascii = asciiWidth(text, size);
  if (ascii !== undefined) {
    return ascii;
  }
  const pairs = measured?.[size].pairs;
  let width = 0;
  let previous = "";
  for (const char of text) {
    width += charWidth(char, size) + (pairs?.get(previous + char) ?? 0);
    previous = char;
  }
  return width;
}

/** The end of a name that is too long for one line, or undefined if it fits. */
export function restOfName(name: string): string | undefined {
  if (
    name.length < MIN_LONG_LENGTH ||
    textWidth(name, "name") <= MAX_VISIBLE_WIDTH
  ) {
    return undefined;
  }
  return name.slice(fittingLength(name, REST_START));
}

/** How many characters from the start of `name` are at most `maxWidth` wide. */
function fittingLength(name: string, maxWidth: number): number {
  let width = 0;
  let length = 0;
  for (const char of name) {
    width += charWidth(char, "name");
    if (width > maxWidth) {
      break;
    }
    length += char.length;
  }
  return length;
}

/** Spaces that are `width` wide, as nearly as possible. */
function spaces(width: number, size: Size): string {
  const space = charWidth(SPACE, size);
  const hairSpace = charWidth(HAIR_SPACE, size);
  let best = "";
  let bestError = Math.abs(width);
  for (let hair = 0; hair <= 4; hair++) {
    const count = Math.max(0, Math.round((width - hair * hairSpace) / space));
    const error = Math.abs(width - hair * hairSpace - count * space);
    if (error < bestError) {
      bestError = error;
      best = SPACE.repeat(count) + HAIR_SPACE.repeat(hair);
    }
  }
  return best;
}

export interface Row {
  name: string;
  /** The text of each column, empty where there is none. */
  cells: string[];
}

export interface AlignedRow {
  /** Spaces to put at the end of the name. */
  padding: string;
  /** What to show after the name. */
  text: string;
  /** For a name that is too long for its column: how to show it in two lines. */
  lines?: [string, string];
}

/**
 * The text to show after each name, so that the columns in `rightAligned` and the others line up,
 * and the spaces to put at the end of the name for that. They are not in the text, because VS Code
 * shows that again when the mouse is over it.
 */
export function alignColumns(rows: Row[], rightAligned: number): AlignedRow[] {
  const nameLines = rows.map(({ name }): AlignedRow["lines"] => {
    if (textWidth(name, "name") <= MAX_NAME_WIDTH) {
      return undefined;
    }
    const maxWidth = MAX_NAME_WIDTH - charWidth(ELLIPSIS, "name");
    const length = fittingLength(name, maxWidth);
    return [name.slice(0, length) + ELLIPSIS, name.slice(length)];
  });
  const nameWidths = rows.map((row, i) =>
    textWidth(nameLines[i]?.[0] ?? row.name, "name"),
  );
  const cellWidths = rows.map((row) =>
    row.cells.map((cell) => textWidth(cell, "description")),
  );
  const nameColumn = nameWidths.reduce((max, width) => Math.max(max, width), 0);
  // Where each column starts, counted from the end of the name column.
  const widths: number[] = [];
  for (const row of cellWidths) {
    row.forEach((width, i) => (widths[i] = Math.max(widths[i] ?? 0, width)));
  }
  const starts: number[] = [];
  let end = 0;
  for (const width of widths) {
    starts.push(end);
    end += width > 0 ? width + GAP : 0;
  }
  return rows.map((row, r) => {
    let padding = "";
    let text = "";
    // Where the text ends so far. The name is drawn larger.
    let at = (nameWidths[r] - nameColumn) / DESCRIPTION_SCALE;
    row.cells.forEach((cell, i) => {
      if (cell === "") {
        return;
      }
      const width = cellWidths[r][i];
      const target = starts[i] + (i === rightAligned ? widths[i] - width : 0);
      if (text === "") {
        padding = spaces(Math.max(0, target - at) * DESCRIPTION_SCALE, "name");
        at += textWidth(padding, "name") / DESCRIPTION_SCALE + width;
        text = cell;
      } else {
        const gap = spaces(Math.max(GAP / 2, target - at), "description");
        at += textWidth(gap, "description") + width;
        text += gap + cell;
      }
    });
    return { padding, text, lines: nameLines[r] };
  });
}
