// Check that the translations fit the texts in the source: node test/l10n.js
// Each language needs all of them, with the same placeholders, and nothing that is not used.
// `--list` prints the texts of the source, as a start for a new l10n/bundle.l10n.<language>.json.
const fs = require("fs");
const path = require("path");
const ts = require("typescript");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const problems = [];

/** The texts given to `l10n.t()`, which are also the keys of the translations. */
function sourceTexts() {
  const texts = {};
  for (const name of fs.readdirSync(path.join(root, "src")).sort()) {
    const file = ts.createSourceFile(
      name,
      read(`src/${name}`),
      ts.ScriptTarget.Latest,
      true,
    );
    const visit = (node) => {
      if (
        ts.isCallExpression(node) &&
        /\bl10n\.t$/.test(node.expression.getText())
      ) {
        const [text] = node.arguments;
        if (ts.isStringLiteral(text)) {
          texts[text.text] = text.text;
        } else {
          problems.push(`src/${name}: not a plain text: ${text.getText()}`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return texts;
}

/** The numbers of the placeholders, such as `{0}`, and what is in backquotes. */
const fixedParts = (text) =>
  (text.match(/\{\d+\}|`[^`]+`/g) ?? []).sort().join(" ");

function compare(file, texts) {
  const translated = JSON.parse(read(file));
  for (const [key, text] of Object.entries(texts)) {
    if (!translated[key]) {
      problems.push(`${file}: missing: ${key}`);
    } else if (fixedParts(translated[key]) !== fixedParts(text)) {
      problems.push(`${file}: other placeholders or code: ${key}`);
    }
  }
  for (const key of Object.keys(translated)) {
    if (!(key in texts)) {
      problems.push(`${file}: not used: ${key}`);
    }
  }
}

const texts = sourceTexts();
if (process.argv.includes("--list")) {
  console.log(JSON.stringify(texts, null, 2));
  process.exit();
}

// The texts of package.json are in package.nls.json, under the names that it has in `%`.
const names = [...read("package.json").matchAll(/"%([^"%]+)%"/g)].map(
  ([, name]) => name,
);
const manifest = JSON.parse(read("package.nls.json"));
names
  .filter((name) => !manifest[name])
  .forEach((name) => problems.push(`package.nls.json: missing: ${name}`));
Object.keys(manifest)
  .filter((name) => !names.includes(name))
  .forEach((name) => problems.push(`package.nls.json: not used: ${name}`));

const languages = (files, pattern) =>
  files
    .map((file) => pattern.exec(file)?.[1])
    .filter(Boolean)
    .sort();
const ofSource = languages(
  fs.readdirSync(path.join(root, "l10n")),
  /^bundle\.l10n\.(.+)\.json$/,
);
const ofManifest = languages(
  fs.readdirSync(root),
  /^package\.nls\.(.+)\.json$/,
);
if (ofSource.join() !== ofManifest.join()) {
  problems.push(
    `other languages in l10n (${ofSource}) than in package.nls (${ofManifest})`,
  );
}
ofSource.forEach((language) =>
  compare(`l10n/bundle.l10n.${language}.json`, texts),
);
ofManifest.forEach((language) =>
  compare(`package.nls.${language}.json`, manifest),
);

problems.forEach((problem) => console.error(problem));
console.log(
  `${Object.keys(texts).length + names.length} texts, translated to: ${ofSource.join(", ")}`,
);
process.exitCode = problems.length > 0 ? 1 : 0;
