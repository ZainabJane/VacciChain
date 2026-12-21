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
 */
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src');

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
      if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) continue;
      // Docs may be written with or without the /v1 prefix.
      routes.set(`${method.toUpperCase()} ${toOpenApi(p.replace(/^\/v1(?=\/)/, ''))}`, op);
    }
  }
  return routes;
}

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
  console.log('  ✓ every reference example matches the spec');
}

if (require.main === module) main();

module.exports = {
  mountedRoutes,
  documentedRoutes,
  toOpenApi,
  parseReferenceExamples,
  resolveSpecPath,
  validateAgainstSchema,
  checkReferenceExamples,
};
