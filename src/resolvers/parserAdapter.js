/**
 * TEMPORARY STUB for the lab file parser.
 *
 * Vinz owns the real parser in src/utils/labParser.js. Until it is merged, this
 * file stands in for it. When it lands, replace this whole file with:
 *
 *   export { parseLab } from '../utils/labParser';
 *
 * Contract: parseLab(text) takes the raw CSV/JSON file contents and returns an
 * array of rows, sorted Critical -> Abnormal -> Normal. Each row has the 12
 * schema fields plus `status`.
 *
 * The stub ignores `text` and always returns the same made-up (synthetic) rows.
 */

const STUB_ROWS = [
  {
    patientId: 'PT-0000-001',
    sampleId: 'S-0001',
    collectedAt: '2026-12-01T08:00:00Z',
    marker: 'Potassium',
    type: 'numeric',
    value: 6.8,
    unit: 'mmol/L',
    refLow: 3.5,
    refHigh: 5.1,
    critLow: 2.8,
    critHigh: 6.2,
    expected: null,
    status: 'Critical',
  },
  {
    patientId: 'PT-0000-001',
    sampleId: 'S-0001',
    collectedAt: '2026-12-01T08:00:00Z',
    marker: 'Glucose',
    type: 'numeric',
    value: 128,
    unit: 'mg/dL',
    refLow: 70,
    refHigh: 99,
    critLow: 40,
    critHigh: 400,
    expected: null,
    status: 'Abnormal',
  },
  {
    patientId: 'PT-0000-001',
    sampleId: 'S-0001',
    collectedAt: '2026-12-01T08:00:00Z',
    marker: 'Sodium',
    type: 'numeric',
    value: 140,
    unit: 'mmol/L',
    refLow: 135,
    refHigh: 145,
    critLow: 120,
    critHigh: 160,
    expected: null,
    status: 'Normal',
  },
  {
    patientId: 'PT-0000-001',
    sampleId: 'S-0001',
    collectedAt: '2026-12-01T08:00:00Z',
    marker: 'CYP2C19',
    type: 'genotype',
    value: 'Wild-Type',
    unit: null,
    refLow: null,
    refHigh: null,
    critLow: null,
    critHigh: null,
    expected: 'Wild-Type',
    status: 'Normal',
  },
];

// eslint-disable-next-line no-unused-vars
export function parseLab(text) {
  // Return copies so a caller can't accidentally change the stub data.
  return STUB_ROWS.map((row) => ({ ...row }));
}
