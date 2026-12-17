/**
 * Exports the Prism logo kit (docs/brand/kit) and the app's icons from the one geometry file.
 *   npm run brand:kit
 * wordmark.json holds "Prism" and "by Eiden" as outlines of Plus Jakarta Sans, so no font is needed.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { BRAND, FACETS } from "../../src/components/brand/geometry";
import word from "./wordmark.json";

const KIT = "docs/brand/kit";
const color = { ribbon: BRAND.azure, fold: BRAND.fold, arrow: BRAND.lime } as const;
const arrow = FACETS.find((f) => f.id === "arrow")!.points;

const mark = () => FACETS.map((f) => `<polygon points="${f.points}" fill="${color[f.kind]}"/>`).join("");
/** One colour: the fold shadows become gaps, and a gap separates the arrow from the ribbon. */
const mono = (c: string) =>
  `<mask id="gap" maskUnits="userSpaceOnUse" x="0" y="0" width="513" height="700"><path fill="#fff" d="M0 0h513v700H0z"/><polygon points="${arrow}" fill="#000" stroke="#000" stroke-width="26"/></mask>` +
  `<g fill="${c}"><g mask="url(#gap)">${FACETS.filter((f) => f.kind === "ribbon").map((f) => `<polygon points="${f.points}"/>`).join("")}</g><polygon points="${arrow}"/></g>`;

const svg = (w: number, h: number, body: string, x = 0, y = 0) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" role="img" aria-label="Prism">${body}</svg>\n`;
/** The wordmark sits on the bowl: cap height runs from the arrowhead's top edge to the bowl's bottom. */
const prism = (c: string) => `<path transform="translate(623 517) scale(1.0257)" fill="${c}" d="${word.prism.d}"/>`;
const by = (c: string) => `<path transform="translate(630 655) scale(.27)" fill="${c}" d="${word.by.d}"/>`;
const W = Math.ceil(623 + word.prism.w * 1.0257);
const tile = (bg: string, r: number, scale: number) => {
  const h = 1024 * scale, k = h / 700, w = 513 * k;
  return svg(1024, 1024, `<rect width="1024" height="1024" rx="${r}" fill="${bg}"/><g transform="translate(${(1024 - w) / 2} ${(1024 - h) / 2}) scale(${k})">${mark()}</g>`);
};

const logos: Record<string, [string, number]> = {
  "prism-mark": [svg(513, 700, mark()), 1024],
  "prism-mark-mono-obsidian": [svg(513, 700, mono(BRAND.obsidian)), 1024],
  "prism-mark-mono-white": [svg(513, 700, mono("#fff")), 1024],
  "prism-lockup-on-light": [svg(W, 700, mark() + prism(BRAND.obsidian)), 2400],
  "prism-lockup-on-dark": [svg(W, 700, mark() + prism("#fff")), 2400],
  "prism-lockup-mono-obsidian": [svg(W, 700, mono(BRAND.obsidian) + prism(BRAND.obsidian)), 2400],
  "prism-lockup-mono-white": [svg(W, 700, mono("#fff") + prism("#fff")), 2400],
  "prism-by-eiden-on-light": [svg(W, 700, mark() + prism(BRAND.obsidian) + by("#586579")), 2400],
  "prism-by-eiden-on-dark": [svg(W, 700, mark() + prism("#fff") + by("#B9C8DA")), 2400],
};
const png = (s: string, width: number) => sharp(Buffer.from(s), { density: 300 }).resize({ width }).png({ compressionLevel: 9 }).toBuffer();

/** .ico container around PNG images. */
function ico(images: { size: number; data: Buffer }[]) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, data }, i) => {
    const at = 6 + 16 * i;
    head.writeUInt8(size, at);
    head.writeUInt8(size, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(data.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map((i) => i.data)]);
}

async function main() {
  for (const d of [`${KIT}/logo`, `${KIT}/icon`, "public/icons"]) mkdirSync(d, { recursive: true });
  for (const [name, [s, width]] of Object.entries(logos)) {
    writeFileSync(`${KIT}/logo/${name}.svg`, s);
    writeFileSync(`${KIT}/logo/${name}.png`, await png(s, width));
  }
  const app = tile("#fff", 232, 0.64);
  const square = tile("#fff", 0, 0.56); // full-bleed: iOS and Android cut their own corners
  const tab = svg(720, 720, mark(), -103.5, -10);
  writeFileSync(`${KIT}/icon/prism-app-icon.svg`, app);
  writeFileSync(`${KIT}/icon/prism-favicon.svg`, tab);
  for (const n of [1024, 512, 192, 64]) writeFileSync(`${KIT}/icon/prism-app-icon-${n}.png`, await png(app, n));

  writeFileSync("src/app/icon.svg", tab);
  writeFileSync("src/app/apple-icon.png", await png(square, 180));
  writeFileSync("public/icons/icon-192.png", await png(app, 192));
  writeFileSync("public/icons/icon-512.png", await png(app, 512));
  writeFileSync("public/icons/maskable-512.png", await png(square, 512));
  writeFileSync("src/app/favicon.ico", ico(await Promise.all([16, 32, 48].map(async (size) => ({ size, data: await png(tab, size) })))));
}
main();
