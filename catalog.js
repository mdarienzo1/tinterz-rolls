'use strict';
/* Film catalog. Seeded from the clipboard count sheet and the shelf label photos (Dec 2026).
   Anything not listed here can be added in the app and is stored in the shared database. */

const CATS = [
  { id: 'tint', name: 'Window tint' },
  { id: 'ppf-clear', name: 'Clear PPF' },
  { id: 'ppf-matte', name: 'Matte PPF' },
  { id: 'ppf-color', name: 'Color PPF' },
  { id: 'other', name: 'Other film' },
];

/* Llumar item numbers: shade -> SAP item number for each size (null where there is none).
   The SAP number is the first barcode on the box label. Costs are not kept in this file,
   because the files of a hosted web app can be read by anyone. They live in the database. */
const PRICE_SRC = '';
const LLUMAR_GRID = {
  Classic: { sizes: ['20x100', '24x100', '30x100', '36x100', '40x100', '60x100'], sap: {
    5: ['50149441', '50149507', '50149542', '50149444', '50149516', '50149454'],
    15: ['50166547', '50166476', '50166473', '50166477', '50166552', '50166474'],
    20: ['50166604', '50166653', null, '50166663', '50166654', '50166578'],
    30: ['50165264', '50165260', '50165263', '50165255', '50165262', '50165261'],
    35: ['50166293', '50166331', '50166311', '50166180', '50166209', '50166301'],
    40: ['50166660', '50166665', null, '50166664', '50166440', '50166658'],
    50: ['50166843', '50166847', null, '50166854', '50167730', '50166848'] } },
  CTX: { sizes: ['20x100', '24x100', '36x100', '40x100', '60x100'], sap: {
    5: ['50157676', '50157698', '50157677', '50157678', '50157679'],
    15: ['50157680', '50157692', '50157681', '50157702', '50157682'],
    25: ['50206290', '50206140', '50206311', '50206312', '50206313'],
    30: ['50157683', '50157699', '50157684', '50157685', '50157686'],
    35: ['50157687', '50157700', '50157688', '50157703', '50157689'],
    40: ['50157690', '50157816', '50157691', '50157693', '50157694'],
    50: ['50157695', '50157701', '50157696', '50157704', '50157697'] } },
  Air: { sizes: ['36x100', '40x100', '60x100', '72x100'], sap: {
    80: ['50156380', '50232854', '50156398', '50157509'] } },
};
const gridSpecs = (line, extra = {}) => {
  const G = LLUMAR_GRID[line], out = {};
  for (const [shade, saps] of Object.entries(G.sap)) out[shade] = G.sizes.filter((_, i) => saps[i]);
  for (const [shade, sizes] of Object.entries(extra)) out[shade] = [...new Set([...(out[shade] || []), ...sizes])];
  return out;
};

/* Tint lines. Classic (ATC), CTX and Air carry every shade and size on the Llumar price list.
   Pinnacle and Stratos are as they appear on the clipboard count sheet (no price list yet).
   specs: shade (VLT %) -> sizes (inches x feet). */
const TINT_LINES = [
  { line: 'Classic', tier: 'Dyed', brand: 'Llumar', code: 'ATC', specs: gridSpecs('Classic') },
  { line: 'CTX', tier: 'Hybrid', brand: 'Llumar', code: 'CTX', specs: gridSpecs('CTX') },
  { line: 'Air', tier: 'Ceramic', brand: 'Llumar', code: 'AIR', specs: gridSpecs('Air') },
  { line: 'Pinnacle', tier: 'Ceramic', brand: 'Llumar / F-1', code: 'PIPL',
    specs: { 80: ['40x100'], 50: ['40x100', '60x100', '72x100'], 30: ['40x100', '60x100'], 15: ['32x100', '40x100', '60x100'], 5: ['40x100', '60x100'] } },
  { line: 'Stratos', tier: 'Ceramic Plus', brand: 'Llumar', code: '',
    specs: { 70: ['36x100', '60x50'], 50: ['40x100', '60x50'], 30: ['40x100', '60x50'], 15: ['40x100', '60x50'] } },
];

/* PPF seen on the shelf. Clear and matte SunTek need a size typed the first time they are received. */
const PPF_SEEN = [
  /* From Eastman invoices, Oct to Dec 2026 */
  { cat: 'ppf-clear', brand: 'SunTek', line: 'Reaction CAP Clear', size: '60x50' },
  { cat: 'ppf-clear', brand: 'SunTek', line: 'Reaction CAP Clear', size: '72x50' },
  { cat: 'ppf-clear', brand: 'SunTek', line: 'Reaction Clear', size: '60x50' },
  { cat: 'ppf-matte', brand: 'SunTek', line: 'Ultra CAP Matte', size: '60x50' },
  { cat: 'ppf-color', brand: 'SunTek', line: 'Altered Black CAP', size: '60x50' },
  { cat: 'other', brand: 'Llumar', line: 'DR 05 Dual Reflective', size: '48x100' },
  /* Ultrafit proforma invoices, 2025 to May 2026 */
  { cat: 'ppf-color', brand: 'Ultrafit', line: 'XP Black', size: '60x50' },
  { cat: 'ppf-color', brand: 'Ultrafit', line: 'XP Black Carbon', size: '60x20' },
  { cat: 'ppf-color', brand: 'Ultrafit', line: 'XP Aurora Forest', size: '60x59' },
  { cat: 'ppf-color', brand: 'Ultrafit', line: 'XP Aurora Silver', size: '60x59' },
  { cat: 'ppf-clear', brand: 'Ultrafit', line: 'WinCrest EVO', size: '48x50' },
  /* Pure order history, 2024 to Sep 2026 */
  { cat: 'ppf-color', brand: 'Pure', line: 'Cement Grey (PUR-131)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Crayon Grey (PUR-129)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Dubai Gray (PUR-134)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Frozen White (PUR-166)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Galaxy Black (PUR-149)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Gloss Snow White (PUR-143)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Hulk Green (PUR-112)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Liquid Sapphire (PUR-178)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Love Pink (PUR-155)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Matcha Green (PUR-109)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Metallic Forest Green (PUR-113)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Metallic Gold Rose (PUR-128)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Metallic Magenta (PUR-156)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Miami Blue (PUR-103)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Mystic Green (PUR-111)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Obsidian Green (PUR-117)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Obsidian Purple (PUR-120)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Obsidian Red (PUR-123)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Pacific Green (PUR-114)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Pearl Opal (PUR-124)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Periwinkle (PUR-118)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Platinum (PUR-137)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Powder Blue (PUR-101)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Prism Black (PUR-148)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Purple Rain (PUR-167)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Redhood (PUR-122)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Satin Ashen Gray (PUR-176)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Satin Balloon White (PUR-171)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Satin Bullet (PUR-140)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Satin Dark Gray (PUR-162)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Satin Forest Green (PUR-173)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Satin Liquid Tungsten Steel (PUR-175)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Satin Military Green (PUR-174)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Satin Snow White (PUR-144)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Stone Silver (PUR-130)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Tanz Blue (PUR-107)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Teal Topaz (PUR-152)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Pure', line: 'Unicorns Blood (PUR-168)', size: '60x50' },
  /* From box label photos */
  { cat: 'ppf-matte', brand: 'SunTek', line: 'Ultra CAP Matte', size: '72x50' },
  { cat: 'ppf-color', brand: 'Ultrafit', line: 'XP Black Matte', size: '60x50' },
  { cat: 'ppf-color', brand: 'UPPF', line: 'Cobia Iceflash (CL8005)', size: '60x50' },
  { cat: 'ppf-color', brand: 'Terminax', line: 'Satin Royal Purple (M618S)', size: '60x10' },
  { cat: 'ppf-color', brand: 'GSWF Defender', line: 'Sky Blue', size: '60x54' },
  { cat: 'ppf-color', brand: 'GSWF Defender', line: 'Satin Deep Grey', size: '60x54' },
  { cat: 'ppf-color', brand: 'Autobahn', line: 'Starke PPF', size: '60x10' },
  { cat: 'ppf-clear', brand: 'Kaizer (IVIOS)', line: 'Perform X2 Clear', size: '1220mm x 13m' },
];

const DEFAULT_BRANDS = {
  other: ['Llumar'],
  'ppf-clear': ['SunTek', 'Ultrafit'],
  'ppf-matte': ['SunTek'],
  'ppf-color': ['Ultrafit', 'UPPF', 'Pure', 'Terminax', 'GSWF Defender', 'SunTek', 'Autobahn'],
};
const DEFAULT_LINES = {};

const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const pidOf = p => p.cat === 'tint'
  ? `tint-${slug(p.line)}-${String(p.shade).padStart(2, '0')}-${slug(p.size)}`
  : `${p.cat === 'other' ? 'other' : 'ppf'}-${slug(p.brand)}-${slug(p.line)}-${slug(p.size)}`;

const BUILTIN = new Map();
for (const L of TINT_LINES) {
  for (const [shade, sizes] of Object.entries(L.specs)) {
    for (const size of sizes) {
      const p = { cat: 'tint', brand: L.brand, line: L.line, shade: Number(shade), size };
      p.id = pidOf(p);
      BUILTIN.set(p.id, p);
    }
  }
}
for (const q of PPF_SEEN) {
  const p = { ...q, shade: null };
  p.id = pidOf(p);
  BUILTIN.set(p.id, p);
}

/* Manufacturer item numbers (the first barcode on Eastman labels: Llumar, Formula One, SunTek).
   These identify the film, not the individual roll. */
const SEED_CODES = {
  '50157157': pidOf({ cat: 'tint', line: 'Pinnacle', shade: 5, size: '40x100' }),
  '50240212': pidOf({ cat: 'ppf-matte', brand: 'SunTek', line: 'Ultra CAP Matte', size: '72x50' }),
  '50157160': pidOf({ cat: 'tint', line: 'Pinnacle', shade: 15, size: '40x100' }),
  '50157163': pidOf({ cat: 'tint', line: 'Pinnacle', shade: 30, size: '40x100' }),
  '50157187': pidOf({ cat: 'tint', line: 'Pinnacle', shade: 50, size: '40x100' }),
  '50157186': pidOf({ cat: 'tint', line: 'Pinnacle', shade: 50, size: '60x100' }),
  '50198632': pidOf({ cat: 'ppf-matte', brand: 'SunTek', line: 'Ultra CAP Matte', size: '60x50' }),
  '50230005': pidOf({ cat: 'ppf-clear', brand: 'SunTek', line: 'Reaction CAP Clear', size: '60x50' }),
  '50260307': pidOf({ cat: 'ppf-clear', brand: 'SunTek', line: 'Reaction CAP Clear', size: '72x50' }),
  '50229397': pidOf({ cat: 'ppf-clear', brand: 'SunTek', line: 'Reaction Clear', size: '60x50' }),
  '50220958': pidOf({ cat: 'ppf-color', brand: 'SunTek', line: 'Altered Black CAP', size: '60x50' }),
  '50215033': pidOf({ cat: 'other', brand: 'Llumar', line: 'DR 05 Dual Reflective', size: '48x100' }),
};
const DEFAULT_PRICES = {}; /* empty on purpose: import a list on the Cost tab */
for (const [line, G] of Object.entries(LLUMAR_GRID)) {
  for (const [shade, saps] of Object.entries(G.sap)) {
    saps.forEach((sap, i) => {
      if (!sap) return;
      const pid = pidOf({ cat: 'tint', line, shade: Number(shade), size: G.sizes[i] });
      SEED_CODES[sap] = pid;
    });
  }
}
