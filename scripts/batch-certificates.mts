// Headless batch 헌금증명서 generation reusing excel-processor's own
// template + generator. Run: npx tsx scripts/batch-certificates.mts [donors.json] [outDir]
// donors.json: [{donorName, donorAddress, donorEmail, year, monthly:[12 numbers], total}]
// Without args: generates one FAKE sample donor.
// Env: STAMP_IMAGE_PATH (church stamp+signature PNG/JPG, embedded as data URL
// at runtime; never commit the image), ISSUE_DATE (de-DE, default today).
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { homedir } from 'node:os';
import { jsPDF } from 'jspdf';
// @ts-ignore number-to-words has no types here
import * as numberToWords from 'number-to-words';
import { BUILT_IN_TEMPLATES } from '../src/templates/built-in.ts';
import { formatAmountInGermanWords } from '../src/utils/germanFormatter.ts';

// generatePDF() ends with doc.save() (browser download). Patch jsPDF save
// to capture bytes instead, so the exact same rendering code runs headless.
let captured: Uint8Array | null = null;
(jsPDF as any).API.save = function () {
  captured = new Uint8Array(this.output('arraybuffer'));
  return this;
};
import { generatePDF } from '../src/components/PDFGenerator/generator.ts';

const MONTH_KEYS = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
// Template: 우리교회 헌금 영수증 (created on 20260219), per Chimin's example.
const template = BUILT_IN_TEMPLATES.find(t => t.id === 'german-donation-receipt1')!;
const defaults = (template as any).customFieldDefaults ?? {};

// Settings exactly as in Chimin's example screenshots / example PDF.
const CONFIG = {
  signatureLocation: 'Kelsterbach',
  taxExemptionOption: 'freistellungsbescheid', // Tax Exemption According to Exemption Notice
  taxNumber1: 'Frankfurt/Main StNr. 14 255 72251',
  taxDate1: '23.12.2025',
  assessmentPeriod: '', // set from Freistellungsbescheid when known; omitted when empty
  verzichtJa: 'false',   // Waiver of Expenditure Reimbursement: No
  verzichtNein: 'true',
  notMembership: 'false', // Not a Membership Fee: unchecked (as in 2024/2025 certificates)
};

function stampDataUrl(): string {
  const p = process.env.STAMP_IMAGE_PATH
    ?? join(homedir(), 'workspace/user/media_library/image/03_stamp_small.png');
  if (!existsSync(p)) return '';
  const mime = extname(p).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg';
  return `data:${mime};base64,${readFileSync(p).toString('base64')}`;
}
const STAMP = stampDataUrl();

function amountInWordsDe(total: number): string {
  // Mirror CustomFieldsDialog behaviour if it computes words; fallback German-ish via number-to-words en is wrong,
  // so require caller to pass amountInWords for production. Sample uses placeholder text.
  return '';
}

export async function generateOne(d: any, outDir: string): Promise<string> {
  const monthly: Record<string, string> = {};
  // Example PDF shows whole euros without decimals (EUR 100), cents kept.
  MONTH_KEYS.forEach((k, i) => {
    const v = Number(d.monthly?.[i] ?? 0);
    monthly[k] = Number.isInteger(v) ? String(v) : v.toFixed(2);
  });
  const customFields: Record<string, string | number> = {
    ...defaults,
    donorName: d.donorName,
    donorAddress: d.donorAddress,
    donorEmail: d.donorEmail ?? '',
    amount: Number(d.total).toFixed(2),
    amountInWords: d.amountInWords ?? formatAmountInGermanWords(Number(d.total)),
    year: d.year ?? 2026,
    issueDate: d.issueDate ?? process.env.ISSUE_DATE
      ?? new Date().toLocaleDateString('de-DE'),
    signatureLocation: d.signatureLocation ?? CONFIG.signatureLocation,
    taxNumber1: CONFIG.taxNumber1,
    taxDate1: CONFIG.taxDate1,
    assessmentPeriod: d.assessmentPeriod ?? CONFIG.assessmentPeriod,
    verzichtJa: CONFIG.verzichtJa,
    verzichtNein: CONFIG.verzichtNein,
    taxExemptionOption: d.taxExemptionOption ?? CONFIG.taxExemptionOption,
    notMembership: CONFIG.notMembership,
    pastorSignature: d.pastorSignature ?? STAMP,
    ...monthly,
  };
  captured = null;
  await generatePDF(template, {
    data: [], visibleHeaders: [], includedIndices: new Set(),
    columnTotals: {}, selectedNames: [d.donorName],
    sourceFiles: [], sourceSheets: [], customFields,
    textColor: d.textColor ?? '#FF0000', // app default; example PDF fields are red
  } as any);
  if (!captured) throw new Error('PDF capture failed');
  mkdirSync(outDir, { recursive: true });
  const safe = String(d.donorName).replace(/[^\w\- ]/g, '').trim().replace(/\s+/g, '_');
  const file = join(outDir, `${customFields.year}_헌금증명서_${safe}.pdf`);
  writeFileSync(file, captured);
  return file;
}

const [input, outDir = 'certificates-out'] = process.argv.slice(2);
const donors = input && existsSync(input)
  ? JSON.parse(readFileSync(input, 'utf8'))
  : [{ donorName: 'Max Mustermann', donorAddress: 'Musterstraße 1, 65760 Eschborn',
       donorEmail: 'max@example.com', year: 2026, total: 1234.56,
       monthly: [100,100,100,100,100,100,100,100,100,100,100,134.56] }];
(async () => { for (const d of donors) console.log(await generateOne(d, outDir)); })();
