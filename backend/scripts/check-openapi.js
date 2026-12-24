#!/usr/bin/env node
/**
 * OpenAPI drift check (#43).
 *
 * Compares every route mounted under /v1 (read from src/app.js and the
 * router files) with the paths in the generated OpenAPI document
 * (src/swagger.js, built from @swagger JSDoc blocks). Exits 1 when a mounted
 * route has no documentation, or when the spec documents a route that is
 * not mounted, and when a documented operation lacks responses.
 *
 *   npm run docs:check
 *
 * Schema compatibility (#170):
 *
 *   node scripts/check-openapi.js --baseline            # diff against committed baseline
 *   node scripts/check-openapi.js --baseline --update   # rewrite the committed baseline
 *
 * The baseline lives in tests/fixtures/openapi-baseline.json and is a
 * canonical (sorted) serialization of the generated spec. Breaking changes
 * (removed paths/operations, removed or newly required fields, changed types,
 * removed enum values, changed response status codes) fail the check unless
 * the API version in src/middleware/apiVersion.js was bumped and a matching
 * `## Migration` note exists in docs/api-reference.md.
 */
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src');
const ROOT = path.join(__dirname, '..');
const BASELINE_PATH = path.join(ROOT, 'tests', 'fixtures', 'openapi-baseline.json');
const API_VERSION_FILE = path.join(SRC, 'middleware', 'apiVersion.js');
const API_REFERENCE_FILE = path.join(ROOT, 'docs', 'api-reference.md');
const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'];
=======

/** `v1.use('/auth', authRoutes)` + `const authRoutes = require('./routes/auth')` → { '/auth': ['auth.js'] } */
function mountedRouters() {
  const app = fs.readFileSync(path.join(SRC, 'app.js'), 'utf8');
  const requires = {};
  for (const m of app.matchAll(/const (\w+) = require\('\.\/routes\/(\w+)'\);/g)) requires[m[1]] = `${m[2]}.js`;
  const mounts = [];
  for (const m of app.matchAll(/v1\.use\('([^']+)',\s*(\w+)\)/g)) {
    if (requires[m[2]]) mounts.push({ prefix: m[1], file: requires[m[2]] });
  }
  return mounts;
}

/** Express `/:wallet` → OpenAPI `/{wallet}`. */
function toOpenApi(p) {
  return p.replace(/:(\w+)/g, '{$1}').replace(/\/$/, '') || '/';
}

function mountedRoutes() {
  const routes = new Set();
  for (const { prefix, file } of mountedRouters()) {
    const source = fs.readFileSync(path.join(SRC, 'routes', file), 'utf8');
    for (const m of source.matchAll(/router\.(get|post|put|patch|delete)\(\s*'([^']+)'/g)) {
      routes.add(`${m[1].toUpperCase()} ${toOpenApi(prefix + (m[2] === '/' ? '' : m[2]))}`);
    }
  }
  return routes;
}

function documentedRoutes(spec) {
  const routes = new Map();
  for (const [p, ops] of Object.entries(spec.paths || {})) {
    for (const [method, op] of Object.entries(ops)) {
      if (!HTTP_METHODS.includes(method)) continue;
      // Docs may be written with or without the /v1 prefix.
      routes.set(`${method.toUpperCase()} ${toOpenApi(p.replace(/^\/v1(?=\/)/, ''))}`, op);
    }
  }
  return routes;
}

/** Recursively sort object keys so the baseline is stable across runs. */
function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canonicalize(value[key]);
    return out;
  }
  return value;
}

function serializeSpec(spec) {
  return `${JSON.stringify(canonicalize(spec), null, 2)}\n`;
}

/** Resolve a local `$ref` (`#/components/schemas/Foo`) against the spec. */
function resolveRef(spec, node, seen = new Set()) {
  let current = node;
  while (current && typeof current === 'object' && typeof current.$ref === 'string') {
    const ref = current.$ref;
    if (!ref.startsWith('#/') || seen.has(ref)) return current;
    seen.add(ref);
    let target = spec;
    for (const part of ref.slice(2).split('/')) {
      target = target == null ? undefined : target[part.replace(/~1/g, '/').replace(/~0/g, '~')];
    }
    if (!target) return current;
    current = target;
  }
  return current;
}

function typeOf(spec, schema) {
  const resolved = resolveRef(spec, schema);
  if (!resolved || typeof resolved !== 'object') return 'unknown';
  if (resolved.type) return Array.isArray(resolved.type) ? resolved.type.slice().sort().join('|') : resolved.type;
  if (resolved.properties) return 'object';
  if (resolved.items) return 'array';
  if (resolved.enum) return 'enum';
  return 'unknown';
}

function enumValues(spec, schema) {
  const resolved = resolveRef(spec, schema);
  return Array.isArray(resolved && resolved.enum) ? resolved.enum.map(String) : null;
}

/**
 * Compare two schemas and push human-readable change records onto `changes`.
 * `direction` is 'request' or 'response'; it decides whether a newly required
 * field or a removed field is breaking.
 */
function diffSchema(spec, before, after, location, direction, changes, depth = 0) {
  if (depth > 12) return;
  const a = resolveRef(spec, before);
  const b = resolveRef(spec, after);
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return;

  const typeA = typeOf(spec, a);
  const typeB = typeOf(spec, b);
  if (typeA !== typeB) {
    changes.push({ breaking: true, kind: 'type-changed', location, detail: `${typeA} → ${typeB}` });
    return;
  }

  const enumA = enumValues(spec, a);
  const enumB = enumValues(spec, b);
  if (enumA || enumB) {
    const removed = (enumA || []).filter((v) => !(enumB || []).includes(v));
    const added = (enumB || []).filter((v) => !(enumA || []).includes(v));
    for (const v of removed) {
      changes.push({ breaking: true, kind: 'enum-value-removed', location, detail: v });
    }
    for (const v of added) {
      changes.push({ breaking: false, kind: 'enum-value-added', location, detail: v });
    }
  }

  if (typeA === 'array') {
    diffSchema(spec, a.items, b.items, `${location}[]`, direction, changes, depth + 1);
    return;
  }

  if (typeA === 'object') {
    const propsA = a.properties || {};
    const propsB = b.properties || {};
    const requiredA = new Set(Array.isArray(a.required) ? a.required : []);
    const requiredB = new Set(Array.isArray(b.required) ? b.required : []);

    for (const key of Object.keys(propsA)) {
      if (!(key in propsB)) {
        // A response field disappearing breaks consumers; a request field
        // disappearing only breaks callers that still send it, which is
        // tolerated by most servers but flagged for visibility.
        changes.push({
          breaking: direction === 'response',
          kind: 'field-removed',
          location: `${location}.${key}`,
          detail: direction === 'response' ? 'response field removed' : 'request field removed',
        });
        continue;
      }
      diffSchema(spec, propsA[key], propsB[key], `${location}.${key}`, direction, changes, depth + 1);
    }

    for (const key of Object.keys(propsB)) {
      if (!(key in propsA)) {
        const required = requiredB.has(key);
        changes.push({
          breaking: direction === 'request' && required,
          kind: 'field-added',
          location: `${location}.${key}`,
          detail: required ? 'newly required field' : 'new optional field',
        });
        continue;
      }
      if (requiredB.has(key) && !requiredA.has(key)) {
        changes.push({
          breaking: direction === 'request',
          kind: 'field-now-required',
          location: `${location}.${key}`,
          detail: 'field became required',
        });
      } else if (requiredA.has(key) && !requiredB.has(key)) {
        changes.push({
          breaking: false,
          kind: 'field-optional',
          location: `${location}.${key}`,
          detail: 'field became optional',
        });
      }
    }
  }
}

function mediaSchemas(content) {
  const out = {};
  if (!content || typeof content !== 'object') return out;
  for (const [mediaType, media] of Object.entries(content)) {
    if (media && media.schema) out[mediaType] = media.schema;
  }
  return out;
}

/**
 * Diff two OpenAPI documents. Returns an array of
 * `{ breaking, kind, location, detail }` change records.
 */
function diffSpecs(baseline, current) {
  const changes = [];
  const pathsA = baseline.paths || {};
  const pathsB = current.paths || {};

  for (const p of Object.keys(pathsA)) {
    if (!(p in pathsB)) changes.push({ breaking: true, kind: 'path-removed', location: p, detail: 'path removed' });
  }
  for (const p of Object.keys(pathsB)) {
    if (!(p in pathsA)) changes.push({ breaking: false, kind: 'path-added', location: p, detail: 'path added' });
  }

  for (const p of Object.keys(pathsA)) {
    if (!(p in pathsB)) continue;
    const opsA = pathsA[p] || {};
    const opsB = pathsB[p] || {};
    for (const method of HTTP_METHODS) {
      const opA = opsA[method];
      const opB = opsB[method];
      const label = `${method.toUpperCase()} ${p}`;
      if (opA && !opB) {
        changes.push({ breaking: true, kind: 'operation-removed', location: label, detail: 'operation removed' });
        continue;
      }
      if (!opA && opB) {
        changes.push({ breaking: false, kind: 'operation-added', location: label, detail: 'operation added' });
        continue;
      }
      if (!opA || !opB) continue;

      // Request bodies.
      const reqA = mediaSchemas(opA.requestBody && opA.requestBody.content);
      const reqB = mediaSchemas(opB.requestBody && opB.requestBody.content);
      for (const mediaType of Object.keys(reqA)) {
        if (!(mediaType in reqB)) {
          changes.push({
            breaking: true,
            kind: 'request-media-type-removed',
            location: `${label} request ${mediaType}`,
            detail: 'request media type removed',
          });
          continue;
        }
        diffSchema(current, reqA[mediaType], reqB[mediaType], `${label} request ${mediaType}`, 'request', changes);
      }
      for (const mediaType of Object.keys(reqB)) {
        if (!(mediaType in reqA)) {
          changes.push({
            breaking: false,
            kind: 'request-media-type-added',
            location: `${label} request ${mediaType}`,
            detail: 'request media type added',
          });
        }
      }

      // Parameters (path/query/header/cookie).
      const paramsA = new Map((opA.parameters || []).map((x) => [`${x.in}:${x.name}`, x]));
      const paramsB = new Map((opB.parameters || []).map((x) => [`${x.in}:${x.name}`, x]));
      for (const [key, paramA] of paramsA) {
        if (!paramsB.has(key)) {
          changes.push({
            breaking: paramA.required === true,
            kind: 'parameter-removed',
            location: `${label} parameter ${key}`,
            detail: paramA.required === true ? 'required parameter removed' : 'optional parameter removed',
          });
          continue;
        }
        const paramB = paramsB.get(key);
        if (paramA.schema && paramB.schema) {
          diffSchema(current, paramA.schema, paramB.schema, `${label} parameter ${key}`, 'request', changes);
        }
        if (paramB.required === true && paramA.required !== true) {
          changes.push({
            breaking: true,
            kind: 'parameter-now-required',
            location: `${label} parameter ${key}`,
            detail: 'parameter became required',
          });
        }
      }
      for (const [key, paramB] of paramsB) {
        if (!paramsA.has(key)) {
          changes.push({
            breaking: paramB.required === true,
            kind: 'parameter-added',
            location: `${label} parameter ${key}`,
            detail: paramB.required === true ? 'newly required parameter' : 'new optional parameter',
          });
        }
      }

      // Responses.
      const resA = opA.responses || {};
      const resB = opB.responses || {};
      for (const status of Object.keys(resA)) {
        if (!(status in resB)) {
          changes.push({
            breaking: true,
            kind: 'response-status-removed',
            location: `${label} response ${status}`,
            detail: 'response status code removed',
          });
        }
      }
      for (const status of Object.keys(resB)) {
        if (!(status in resA)) {
          changes.push({
            breaking: false,
            kind: 'response-status-added',
            location: `${label} response ${status}`,
            detail: 'response status code added',
          });
        }
      }
      for (const status of Object.keys(resA)) {
        if (!(status in resB)) continue;
        const contentA = mediaSchemas(resA[status] && resA[status].content);
        const contentB = mediaSchemas(resB[status] && resB[status].content);
        for (const mediaType of Object.keys(contentA)) {
          if (!(mediaType in contentB)) {
            changes.push({
              breaking: true,
              kind: 'response-media-type-removed',
              location: `${label} response ${status} ${mediaType}`,
              detail: 'response media type removed',
            });
            continue;
          }
          diffSchema(
            current,
            contentA[mediaType],
            contentB[mediaType],
            `${label} response ${status} ${mediaType}`,
            'response',
            changes
          );
        }
        for (const mediaType of Object.keys(contentB)) {
          if (!(mediaType in contentA)) {
            changes.push({
              breaking: false,
              kind: 'response-media-type-added',
              location: `${label} response ${status} ${mediaType}`,
              detail: 'response media type added',
            });
          }
        }
      }
    }
  }

  return changes;
}

/** Read the API version declared in src/middleware/apiVersion.js. */
function readApiVersion(file = API_VERSION_FILE) {
  if (!fs.existsSync(file)) return null;
  const source = fs.readFileSync(file, 'utf8');
  const m = source.match(/API_VERSION\s*=\s*['"`]([^'"`]+)['"`]/);
  return m ? m[1] : null;
}

/** True when docs/api-reference.md documents a migration for `version`. */
function hasMigrationNote(version, file = API_REFERENCE_FILE) {
  if (!version || !fs.existsSync(file)) return false;
  const doc = fs.readFileSync(file, 'utf8');
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const heading = new RegExp(`^#{1,6}\\s*Migration\\b[^\\n]*${escaped}`, 'im');
  if (heading.test(doc)) return true;
  // Also accept a `## Migration` section that mentions the version in its body.
  const sections = doc.split(/^#{1,6}\s+/m).slice(1);
  return sections.some((s) => /^Migration\b/i.test(s) && s.includes(version));
}

function baselineCheck(spec, { update = false, baselinePath = BASELINE_PATH } = {}) {
  const serialized = serializeSpec(spec);

  if (update) {
    fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
    fs.writeFileSync(baselinePath, serialized);
    console.log(`OpenAPI baseline written: ${path.relative(ROOT, baselinePath)}`);
    return { updated: true, changes: [] };
  }

  if (!fs.existsSync(baselinePath)) {
    console.log(`  ✗ OpenAPI baseline missing: ${path.relative(ROOT, baselinePath)}`);
    console.log('    run `node scripts/check-openapi.js --baseline --update` to create it');
    return { updated: false, missing: true, changes: [] };
  }

  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  const changes = diffSpecs(baseline, spec);
  const breaking = changes.filter((c) => c.breaking);
  const nonBreaking = changes.filter((c) => !c.breaking);

  console.log(
    `OpenAPI compatibility: ${breaking.length} breaking, ${nonBreaking.length} non-breaking change(s) vs baseline.`
  );
  for (const c of nonBreaking) console.log(`  · ${c.kind}: ${c.location} (${c.detail})`);
  for (const c of breaking) console.log(`  ✗ ${c.kind}: ${c.location} (${c.detail})`);

  if (breaking.length) {
    const version = readApiVersion();
    const documented = hasMigrationNote(version);
    if (version && documented) {
      console.log(`  ✓ breaking changes covered by API version ${version} and its migration note`);
      return { updated: false, changes, breaking, nonBreaking, version, migrationDocumented: true };
    }
    if (!version) console.log('  ✗ no API_VERSION found in src/middleware/apiVersion.js');
    else console.log(`  ✗ docs/api-reference.md has no "## Migration" note for version ${version}`);
    return { updated: false, changes, breaking, nonBreaking, version, migrationDocumented: false };
  }

  return { updated: false, changes, breaking, nonBreaking };
}

function main(argv = process.argv.slice(2)) {
=======
const DOCS = path.join(__dirname, '..', '..', 'docs', 'api-reference.md');

/**
 * Parse fenced JSON examples from docs/api-reference.md.
 *
 * An example block is introduced by a heading or a line of the form
 *   `POST /v1/auth/login` (optionally followed by `→ 200` or `- 200`),
 * and contains one or more ```json fences. The first fence is the request
 * body (when the method accepts one) and a fence preceded by a status line
 * such as `Response 200` / `→ 200` is the response body for that status.
 */
function parseReferenceExamples(markdown) {
  const lines = markdown.split(/\r?\n/);
  const examples = [];
  let current = null;
  let inFence = false;
  let fenceLines = [];
  let pendingStatus = null;

  const flushFence = () => {
    const body = fenceLines.join('\n').trim();
    fenceLines = [];
    if (!current || !body) return;
    if (pendingStatus !== null) {
      current.responses.push({ status: pendingStatus, body: safeJson(body) });
      pendingStatus = null;
    } else if (!current.request) {
      current.request = safeJson(body);
    } else {
      current.responses.push({ status: null, body: safeJson(body) });
    }
  };

  for (const line of lines) {
    if (inFence) {
      if (/^\s*```/.test(line)) {
        inFence = false;
        flushFence();
      } else {
        fenceLines.push(line);
      }
      continue;
    }
    if (/^\s*```json\b/i.test(line)) {
      inFence = true;
      fenceLines = [];
      continue;
    }
    const routeMatch = line.match(/^\s*(?:#{1,6}\s*)?(?:`)?(GET|POST|PUT|PATCH|DELETE)\s+(\/[^\s`]*)(?:`)?(?:\s*(?:→|->|-)\s*(\d{3}))?/i);
    if (routeMatch) {
      current = {
        method: routeMatch[1].toUpperCase(),
        path: routeMatch[2],
        responses: [],
        request: null,
      };
      examples.push(current);
      pendingStatus = routeMatch[3] ? Number(routeMatch[3]) : null;
      continue;
    }
    const statusMatch = line.match(/^\s*(?:response|status)\s*:?\s*(\d{3})\b/i) || line.match(/^\s*(?:→|->)\s*(\d{3})\b/);
    if (statusMatch && current) pendingStatus = Number(statusMatch[1]);
  }
  return examples;
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Resolve a concrete example path (e.g. /v1/users/abc) against spec paths. */
function resolveSpecPath(spec, examplePath) {
  const normalized = toOpenApi(examplePath.replace(/^\/v1(?=\/)/, ''));
  const paths = spec.paths || {};
  for (const [p, ops] of Object.entries(paths)) {
    const candidate = toOpenApi(p.replace(/^\/v1(?=\/)/, ''));
    if (candidate === normalized) return { path: p, ops };
    const pattern = new RegExp(
      '^' + candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{[^}]+\\\}/g, '[^/]+') + '$'
    );
    if (pattern.test(normalized)) return { path: p, ops };
  }
  return null;
}

function resolveSchema(spec, schema) {
  if (!schema) return null;
  if (schema.$ref) {
    const name = schema.$ref.replace(/^#\/components\/schemas\//, '');
    return (spec.components && spec.components.schemas && spec.components.schemas[name]) || null;
  }
  return schema;
}

/** Validate a value against a (subset of) JSON Schema used by the spec. */
function validateAgainstSchema(spec, schema, value, where, problems) {
  const resolved = resolveSchema(spec, schema);
  if (!resolved) return;
  if (resolved.allOf) {
    for (const sub of resolved.allOf) validateAgainstSchema(spec, sub, value, where, problems);
    return;
  }
  if (resolved.oneOf || resolved.anyOf) {
    const options = resolved.oneOf || resolved.anyOf;
    const ok = options.some((sub) => {
      const local = [];
      validateAgainstSchema(spec, sub, value, where, local);
      return local.length === 0;
    });
    if (!ok) problems.push(`${where}: value does not match any allowed schema`);
    return;
  }
  if (resolved.enum && !resolved.enum.includes(value)) {
    problems.push(`${where}: ${JSON.stringify(value)} is not one of ${JSON.stringify(resolved.enum)}`);
  }
  const type = resolved.type;
  if (type === 'object' || resolved.properties) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      problems.push(`${where}: expected object`);
      return;
    }
    for (const req of resolved.required || []) {
      if (!(req in value)) problems.push(`${where}: missing required field "${req}"`);
    }
    for (const [key, sub] of Object.entries(resolved.properties || {})) {
      if (key in value) validateAgainstSchema(spec, sub, value[key], `${where}.${key}`, problems);
    }
  } else if (type === 'array') {
    if (!Array.isArray(value)) {
      problems.push(`${where}: expected array`);
      return;
    }
    if (resolved.items) {
      value.forEach((item, i) => validateAgainstSchema(spec, resolved.items, item, `${where}[${i}]`, problems));
    }
  } else if (type === 'string') {
    if (typeof value !== 'string') problems.push(`${where}: expected string`);
  } else if (type === 'integer') {
    if (!Number.isInteger(value)) problems.push(`${where}: expected integer`);
  } else if (type === 'number') {
    if (typeof value !== 'number') problems.push(`${where}: expected number`);
  } else if (type === 'boolean') {
    if (typeof value !== 'boolean') problems.push(`${where}: expected boolean`);
  }
}

function checkReferenceExamples(spec, problems) {
  if (!fs.existsSync(DOCS)) return 0;
  const examples = parseReferenceExamples(fs.readFileSync(DOCS, 'utf8'));
  for (const example of examples) {
    const label = `${example.method} ${example.path}`;
    const resolved = resolveSpecPath(spec, example.path);
    if (!resolved) {
      problems.push(`example references undocumented route: ${label}`);
      continue;
    }
    const op = resolved.ops[example.method.toLowerCase()];
    if (!op) {
      problems.push(`example references undocumented method: ${label}`);
      continue;
    }
    if (example.request !== undefined && op.requestBody) {
      const content = op.requestBody.content || {};
      const json = content['application/json'];
      if (json && json.schema) {
        validateAgainstSchema(spec, json.schema, example.request, `${label} request`, problems);
      }
    }
    for (const response of example.responses) {
      const status = response.status === null ? '200' : String(response.status);
      const documented = op.responses && (op.responses[status] || op.responses.default);
      if (!documented) {
        problems.push(`example references undocumented status ${status}: ${label}`);
        continue;
      }
      const content = documented.content || {};
      const json = content['application/json'];
      if (json && json.schema && response.body !== undefined) {
        validateAgainstSchema(spec, json.schema, response.body, `${label} ${status}`, problems);
      }
    }
  }
  return examples.length;
}

function main() {
  const spec = require(path.join(SRC, 'swagger.js'));
  const mounted = mountedRoutes();
  const documented = documentedRoutes(spec);
  const problems = [];

  for (const route of [...mounted].sort()) {
    if (!documented.has(route)) problems.push(`undocumented route: ${route}`);
  }
  for (const [route, op] of documented) {
    if (!mounted.has(route)) problems.push(`documented but not mounted: ${route}`);
    else if (!op.responses || Object.keys(op.responses).length === 0) problems.push(`no responses documented: ${route}`);
  }

  const exampleCount = checkReferenceExamples(spec, problems);

  console.log(
    `OpenAPI check: ${mounted.size} mounted route(s), ${documented.size} documented operation(s), ${exampleCount} reference example(s).`
  );
  if (problems.length) {
    for (const p of problems) console.log(`  ✗ ${p}`);
    process.exit(1);
  }
  console.log('  ✓ every mounted route is documented');

  if (argv.includes('--baseline')) {
    const result = baselineCheck(spec, { update: argv.includes('--update') });
    if (result.missing) process.exit(1);
    if (result.breaking && result.breaking.length && !result.migrationDocumented) process.exit(1);
  }
  console.log('  ✓ every reference example matches the spec');
}

if (require.main === module) main();

module.exports = {
  mountedRoutes,
  documentedRoutes,
  toOpenApi,
  canonicalize,
  serializeSpec,
  resolveRef,
  diffSchema,
  diffSpecs,
  readApiVersion,
  hasMigrationNote,
  baselineCheck,
  BASELINE_PATH,
  parseReferenceExamples,
  resolveSpecPath,
  validateAgainstSchema,
  checkReferenceExamples,
};
