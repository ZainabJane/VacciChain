// Return only the fields shown for confirmation. The API remains authoritative.
export function prepareRecord(form, today) {
  const errors = {};
  const address = form.patient_address.trim();
  const name = form.vaccine_name.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase().normalize('NFC');
  const date = form.date_administered;
  if (!/^G[A-Z2-7]{55}$/.test(address)) errors.patient_address = 'invalidAddress';
  if (!name) errors.vaccine_name = 'vaccineRequired';
  else if (name.length > 256 || !/\p{L}/u.test(name)
    || !/^[\p{L}\p{M}\p{Nd} .,'’()/+\-]+$/u.test(name)
    || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(form.vaccine_name)) {
    errors.vaccine_name = 'nameFormat';
  }

  const parsed = new Date(date + 'T00:00:00Z');
  if (!date) errors.date_administered = 'dateRequired';
  else if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(date)
    || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    errors.date_administered = 'dateFormat';
  } else if (date > today) errors.date_administered = 'dateFuture';

  const record = { patient_address: address, vaccine_name: name, date_administered: date, dose_number: 1 };
  for (const key of ['dose_number', 'dose_series']) {
    const value = form[key];
    if (!value) continue;
    if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 4294967295) {
      errors[key] = 'dosePositive';
    } else record[key] = Number(value);
  }
  if (record.dose_number > record.dose_series) errors.dose_number = 'doseExceedsSeries';
  return { errors, record: Object.keys(errors).length ? null : record };
}

export function recordState(record) {
  if (record.status === 'superseded' || record.replaced_by != null) return 'superseded';
  if (record.revoked === true || record.is_revoked === true || record.status === 'revoked') return 'revoked';
  if (record.status === 'active' || record.status === 'valid'
    || (!record.status && (record.revoked === false || record.is_revoked === false))) return 'active';
  return 'unknown';
}
