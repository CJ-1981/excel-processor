// Headless batch 헌금증명서 generation reusing excel-processor's own
// template + generator. Run: npx tsx scripts/batch-certificates.mts [donors.json] [outDir]
// donors.json: [{donorName, donorAddress, donorEmail, year, monthly:[12 numbers], total}]
// Without args: generates one FAKE sample donor.
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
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
const template = BUILT_IN_TEMPLATES.find(t => t.id === 'german-donation-receipt1')!;
const defaults = (template as any).customFieldDefaults ?? {};

function amountInWordsDe(total: number): string {
  // Mirror CustomFieldsDialog behaviour if it computes words; fallback German-ish via number-to-words en is wrong,
  // so require caller to pass amountInWords for production. Sample uses placeholder text.
  return '';
}

export async function generateOne(d: any, outDir: string): Promise<string> {
  const monthly: Record<string, string> = {};
  MONTH_KEYS.forEach((k, i) => { monthly[k] = Number(d.monthly?.[i] ?? 0).toFixed(2); });
  const customFields: Record<string, string | number> = {
    ...defaults,
    donorName: d.donorName,
    donorAddress: d.donorAddress,
    donorEmail: d.donorEmail ?? '',
    amount: Number(d.total).toFixed(2),
    amountInWords: d.amountInWords ?? formatAmountInGermanWords(Number(d.total)),
    year: d.year ?? 2026,
    issueDate: d.issueDate ?? new Date().toLocaleDateString('de-DE'),
    signatureLocation: d.signatureLocation ?? 'Kelsterbach',
    verzichtJa: 'false',
    verzichtNein: 'true',
    taxExemptionOption: d.taxExemptionOption ?? 'option1',
    notMembership: 'true',
    pastorSignature: d.pastorSignature ?? '',
    ...monthly,
  };
  captured = null;
  await generatePDF(template, {
    data: [], visibleHeaders: [], includedIndices: new Set(),
    columnTotals: {}, selectedNames: [d.donorName],
    sourceFiles: [], sourceSheets: [], customFields,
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
       amountInWords: 'eintausendzweihundertvierunddreißig Euro und sechsundfünfzig Cent',
       monthly: [100,100,100,100,100,100,100,100,100,100,100,134.56] }];
(async () => { for (const d of donors) console.log(await generateOne(d, outDir)); })();
