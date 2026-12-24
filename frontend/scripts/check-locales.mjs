import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = resolve(fileURLToPath(new URL('.', import.meta.url)));
const LOCALES_DIR = resolve(SCRIPT_DIR, '..', 'src', 'locales');

// Supported locales. `en` is the baseline; every other locale must provide
// a translation for every key present in en.json.
const SUPPORTED_LOCALES = ['en', 'fr'];
const BASELINE_LOCALE = 'en';

function flatten(value, prefix = '', out = {}) {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) {
      const nextPrefix = prefix ? `${prefix}.${key}` : key;
      flatten(child, nextPrefix, out);
    }
    return out;
  }
  out[prefix] = value;
  return out;
}

function loadLocale(locale) {
  const filePath = join(LOCALES_DIR, `${locale}.json`);
  const raw = readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw);
  return flatten(parsed);
}

function main() {
  let baseline;
  try {
    baseline = loadLocale(BASELINE_LOCALE);
  } catch (error) {
    console.error(`Failed to load baseline locale "${BASELINE_LOCALE}": ${error.message}`);
    process.exit(1);
  }

  const baselineKeys = Object.keys(baseline).sort();
  const baselineKeySet = new Set(baselineKeys);

  let hasMissing = false;

  for (const locale of SUPPORTED_LOCALES) {
    if (locale === BASELINE_LOCALE) continue;

    let localeKeys;
    try {
      localeKeys = Object.keys(loadLocale(locale)).sort();
    } catch (error) {
      console.error(`Failed to load locale "${locale}": ${error.message}`);
      hasMissing = true;
      continue;
    }

    const localeKeySet = new Set(localeKeys);
    const missing = baselineKeys.filter((key) => !localeKeySet.has(key));
    const extra = localeKeys.filter((key) => !baselineKeySet.has(key));

    if (missing.length > 0) {
      hasMissing = true;
      console.error(`\n[${locale}] Missing ${missing.length} required translation(s):`);
      for (const key of missing) {
        console.error(`  - ${key}`);
      }
    }

    if (extra.length > 0) {
      console.warn(`\n[${locale}] Extra ${extra.length} key(s) not present in ${BASELINE_LOCALE}.json:`);
      for (const key of extra) {
        console.warn(`  - ${key}`);
      }
    }

    if (missing.length === 0 && extra.length === 0) {
      console.log(`[${locale}] OK (${localeKeys.length} keys match ${BASELINE_LOCALE}.json)`);
    }
  }

  if (hasMissing) {
    console.error('\nLocale parity check failed: required translations are missing.');
    process.exit(1);
  }

  console.log('\nLocale parity check passed.');
}

main();