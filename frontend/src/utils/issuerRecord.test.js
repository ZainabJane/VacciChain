import { prepareRecord, recordState } from './issuerRecord';
import { countEvent, productCounts } from './productAnalytics';

const fixture = {
  patient_address: 'G' + 'A'.repeat(55),
  vaccine_name: '  He\u0301patite\u00a0  B ',
  date_administered: '2024-02-29',
};
const prepare = changes => prepareRecord({ ...fixture, ...changes }, '2025-01-01');

test('normalizes names, whitespace and dose numbers without rewriting the input', () => {
  const { record } = prepare({ dose_number: '02', dose_series: '3' });
  expect(record).toEqual({ ...fixture, vaccine_name: 'hépatite b', dose_number: 2, dose_series: 3 });
  expect(prepare(record).record).toEqual(record);
  expect(fixture.vaccine_name.startsWith('  ')).toBe(true);
});

test.each(['لقاح', '疫苗', 'टीका', 'Вакцина', 'COVID-19'])('accepts %s', name => {
  expect(prepare({ vaccine_name: name }).record.vaccine_name).toBe(name.toLowerCase());
});

test.each([' ', '<img>', 'a\u200bb', 'a\nb', 'a'.repeat(257), '!!!'])('rejects unsafe names %s', name => {
  expect(prepare({ vaccine_name: name }).record).toBeNull();
});

test.each(['29/02/2024', '2024-2-9', '2023-02-29', '2024-02-29T12:00Z', '2025-01-02'])(
  'rejects ambiguous, impossible or future dates %s', date => {
    expect(prepare({ date_administered: date }).errors.date_administered).toBeTruthy();
  }
);

test('rejects malformed or inconsistent doses', () => {
  expect(prepare({ dose_number: '1.5' }).record).toBeNull();
  expect(prepare({ dose_number: '4', dose_series: '3' }).record).toBeNull();
});

test('keeps replacement evidence separate from revocation', () => {
  expect(recordState({ revoked: false, replaces: 1 })).toBe('active');
  expect(recordState({ revoked: true, replaced_by: 2 })).toBe('superseded');
  expect(recordState({ revoked: true })).toBe('revoked');
  expect(recordState({})).toBe('unknown');
});

test('only counts fixed event names without any additional payload', () => {
  const before = productCounts();
  for (const value of ['Bearer test', 'a.b.c', fixture.patient_address, 'COVID-19', { vaccine_name: 'test' }]) {
    expect(countEvent(value)).toBe(false);
    expect(countEvent('issuer.submit', value)).toBe(false);
  }
  expect(productCounts()).toEqual(before);
  expect(countEvent('issuer.submit')).toBe(true);
  expect(productCounts()['issuer.submit']).toBe(before['issuer.submit'] + 1);
});
