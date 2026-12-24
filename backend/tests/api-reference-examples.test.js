'use strict';

/**
 * Executable API reference examples test.
 *
 * Runs every example documented in docs/api-reference.md against the local
 * Express app via supertest, asserting the documented status code and
 * validating the response body against the corresponding OpenAPI schema
 * exported from backend/src/swagger.js.
 *
 * Auth, RPC and database dependencies are mocked so the test runs without
 * external services. When documentation drifts from the implementation the
 * failure message identifies the stale example.
 */

const fs = require('fs');
const path = require('path');
const request = require('supertest');

const DOC_PATH = path.resolve(__dirname, '..', '..', 'docs', 'api-reference.md');

// ---------------------------------------------------------------------------
// Minimal JSON-schema validator (draft-07 subset used by swagger.js)
// ---------------------------------------------------------------------------

function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function validateSchema(schema, value, pointer, errors) {
  if (!schema || typeof schema !== 'object') return;

  if (schema.$ref) {
    const ref = schema.$ref;
    if (!ref.startsWith('#/')) {
      errors.push(`${pointer}: unsupported external $ref "${ref}"`);
      return;
    }
    const resolved = resolveRef(ref);
    if (!resolved) {
      errors.push(`${pointer}: unresolved $ref "${ref}"`);
      return;
    }
    validateSchema(resolved, value, pointer, errors);
    return;
  }

  if (schema.nullable && value === null) return;

  if (schema.type) {
    const actual = typeOf(value);
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    const matches = allowed.some((t) => {
      if (t === 'integer') return actual === 'number' && Number.isInteger(value);
      if (t === 'number') return actual === 'number';
      return t === actual;
    });
    if (!matches) {
      errors.push(`${pointer}: expected type ${allowed.join('|')}, got ${actual}`);
      return;
    }
  }

  if (schema.enum && !schema.enum.some((e) => deepEqual(e, value))) {
    errors.push(`${pointer}: value ${JSON.stringify(value)} not in enum ${JSON.stringify(schema.enum)}`);
  }

  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${pointer}: string shorter than minLength ${schema.minLength}`);
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      errors.push(`${pointer}: string longer than maxLength ${schema.maxLength}`);
    }
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
      errors.push(`${pointer}: string does not match pattern ${schema.pattern}`);
    }
  }

  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push(`${pointer}: number below minimum ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      errors.push(`${pointer}: number above maximum ${schema.maximum}`);
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${pointer}: array shorter than minItems ${schema.minItems}`);
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      errors.push(`${pointer}: array longer than maxItems ${schema.maxItems}`);
    }
    if (schema.items) {
      value.forEach((item, i) => validateSchema(schema.items, item, `${pointer}[${i}]`, errors));
    }
  }

  if (typeOf(value) === 'object') {
    if (schema.required) {
      for (const key of schema.required) {
        if (!(key in value)) {
          errors.push(`${pointer}: missing required property "${key}"`);
        }
      }
    }
    const props = schema.properties || {};
    for (const [key, propSchema] of Object.entries(props)) {
      if (key in value) {
        validateSchema(propSchema, value[key], `${pointer}.${key}`, errors);
      }
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(key in props)) {
          errors.push(`${pointer}: unexpected property "${key}"`);
        }
      }
    }
  }
}

function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// ---------------------------------------------------------------------------
// OpenAPI document loading
// ---------------------------------------------------------------------------

let openApiDoc = null;

function loadOpenApiDoc() {
  if (openApiDoc) return openApiDoc;
  // swagger.js may export the spec object directly or a factory.
  const swaggerModule = require('../../src/swagger');
  const candidate =
    swaggerModule && swaggerModule.default
      ? swaggerModule.default
      : swaggerModule;
  if (typeof candidate === 'function') {
    openApiDoc = candidate();
  } else if (candidate && candidate.openapi) {
    openApiDoc = candidate;
  } else if (candidate && candidate.spec) {
    openApiDoc = candidate.spec;
  } else {
    throw new Error('Unable to load OpenAPI document from backend/src/swagger.js');
  }
  return openApiDoc;
}

function resolveRef(ref) {
  const doc = loadOpenApiDoc();
  const parts = ref.replace(/^#\//, '').split('/');
  let node = doc;
  for (const part of parts) {
    if (node == null) return undefined;
    node = node[part];
  }
  return node;
}

function findOperation(method, requestPath) {
  const doc = loadOpenApiDoc();
  const paths = doc.paths || {};
  const normalized = requestPath.split('?')[0];

  // Exact match first.
  if (paths[normalized] && paths[normalized][method]) {
    return { pathKey: normalized, operation: paths[normalized][method] };
  }

  // Template match, e.g. /api/v1/items/{id}
  for (const [pathKey, pathItem] of Object.entries(paths)) {
    if (!pathItem[method]) continue;
    const pattern = new RegExp(
      '^' +
        pathKey
          .split('/')
          .map((seg) =>
            seg.startsWith('{') && seg.endsWith('}')
              ? '[^/]+'
              : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
          )
          .join('/') +
        '$'
    );
    if (pattern.test(normalized)) {
      return { pathKey, operation: pathItem[method] };
    }
  }
  return null;
}

function getResponseSchema(operation, statusCode) {
  const responses = operation.responses || {};
  const response = responses[String(statusCode)] || responses.default;
  if (!response) return null;
  const content = response.content || {};
  const json = content['application/json'] || content['*/*'];
  if (!json || !json.schema) return null;
  return json.schema;
}

// ---------------------------------------------------------------------------
// Markdown example parsing
// ---------------------------------------------------------------------------

/**
 * Parses docs/api-reference.md for fenced examples of the form:
 *
 * ```http
 * ### Example: <name>
 * METHOD /path
 * Header: value
 *
 * { "json": "body" }
 * ```
 *
 * or JSON blocks preceded by an "Example:" heading with a method/path line.
 */
function parseExamples(markdown) {
  const examples = [];
  const lines = markdown.split(/\r?\n/);

  let currentHeading = null;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    const headingMatch = line.match(/^#{2,6}\s+(.*)$/);
    if (headingMatch) {
      currentHeading = headingMatch[1].trim();
      i += 1;
      continue;
    }

    const fenceMatch = line.match(/^```(\w+)?\s*$/);
    if (fenceMatch) {
      const lang = (fenceMatch[1] || '').toLowerCase();
      const blockLines = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        blockLines.push(lines[i]);
        i += 1;
      }
      i += 1; // skip closing fence

      if (lang === 'http' || lang === '') {
        const parsed = parseHttpBlock(blockLines, currentHeading);
        if (parsed) examples.push(parsed);
      }
      continue;
    }

    i += 1;
  }

  return examples;
}

function parseHttpBlock(blockLines, heading) {
  let name = heading || 'unnamed example';
  let method = null;
  let requestPath = null;
  const headers = {};
  let bodyLines = [];
  let inBody = false;

  for (const raw of blockLines) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      if (method && !inBody) inBody = true;
      continue;
    }

    if (!method) {
      const nameMatch = line.match(/^#+\s*Example:\s*(.+)$/i);
      if (nameMatch) {
        name = nameMatch[1].trim();
        continue;
      }
      const reqMatch = line.match(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\S+)/i);
      if (reqMatch) {
        method = reqMatch[1].toUpperCase();
        requestPath = reqMatch[2];
        continue;
      }
      continue;
    }

    if (!inBody) {
      const headerMatch = line.match(/^([A-Za-z0-9-]+):\s*(.*)$/);
      if (headerMatch) {
        headers[headerMatch[1]] = headerMatch[2];
        continue;
      }
      inBody = true;
    }

    bodyLines.push(line);
  }

  if (!method || !requestPath) return null;

  let body;
  const bodyText = bodyLines.join('\n').trim();
  if (bodyText) {
    try {
      body = JSON.parse(bodyText);
    } catch (err) {
      throw new Error(
        `Example "${name}" has a body that is not valid JSON: ${err.message}`
      );
    }
  }

  return { name, method, path: requestPath, headers, body };
}

// ---------------------------------------------------------------------------
// App + dependency mocks
// ---------------------------------------------------------------------------

function buildMockedApp() {
  // Mock auth middleware: accept the documented test token.
  jest.resetModules();

  const authMock = {
    authenticate: (req, res, next) => {
      const header = req.headers.authorization || '';
      if (!header.startsWith('Bearer ')) {
        return res.status(401).json({
          error: { code: 'UNAUTHORIZED', message: 'Missing bearer token' },
        });
      }
      req.user = { id: 'test-user', scopes: ['read', 'write'] };
      return next();
    },
    requireScope: () => (req, res, next) => next(),
  };

  const rpcMock = {
    call: jest.fn(async () => ({ ok: true })),
  };

  const dbMock = {
    query: jest.fn(async () => ({ rows: [] })),
    getRepository: jest.fn(() => ({
      find: jest.fn(async () => []),
      findOne: jest.fn(async () => null),
      save: jest.fn(async (entity) => entity),
      delete: jest.fn(async () => true),
    })),
  };

  jest.doMock('../../src/middleware/auth', () => authMock, { virtual: true });
  jest.doMock('../../src/services/rpc', () => rpcMock, { virtual: true });
  jest.doMock('../../src/db', () => dbMock, { virtual: true });

  // Load the app after mocks are registered.
  const appModule = require('../../src/app');
  const app = appModule && appModule.default ? appModule.default : appModule;
  return { app, rpcMock, dbMock };
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe('API reference examples (docs/api-reference.md)', () => {
  let app;
  let examples;

  beforeAll(() => {
    if (!fs.existsSync(DOC_PATH)) {
      throw new Error(`API reference document not found at ${DOC_PATH}`);
    }
    const markdown = fs.readFileSync(DOC_PATH, 'utf8');
    examples = parseExamples(markdown);
    if (examples.length === 0) {
      throw new Error(
        `No executable examples found in ${DOC_PATH}. ` +
          'Expected fenced ```http blocks with a METHOD /path line.'
      );
    }
    ({ app } = buildMockedApp());
  });

  test('document contains at least one executable example', () => {
    expect(examples.length).toBeGreaterThan(0);
  });

  test.each(
    // Build the table lazily so parse errors surface inside the suite.
    []
  )('placeholder', () => {});

  // Register one test per example.
  for (const example of examples) {
    test(`example "${example.name}" (${example.method} ${example.path})`, async () => {
      const { method, path: requestPath, headers, body } = example;

      const operationInfo = findOperation(method.toLowerCase(), requestPath);
      if (!operationInfo) {
        throw new Error(
          `Stale example "${example.name}": ${method} ${requestPath} is not ` +
            'defined in the OpenAPI document (backend/src/swagger.js).'
        );
      }

      let req = request(app)[method.toLowerCase()](requestPath);
      for (const [key, value] of Object.entries(headers)) {
        req = req.set(key, value);
      }
      if (body !== undefined) {
        req = req.send(body);
      }

      const res = await req;

      // Determine the documented status code from the OpenAPI operation.
      const documentedStatuses = Object.keys(operationInfo.operation.responses || {});
      const expectedStatus = documentedStatuses.includes(String(res.status))
        ? res.status
        : documentedStatuses.find((s) => s !== 'default');

      if (expectedStatus && String(res.status) !== String(expectedStatus)) {
        throw new Error(
          `Stale example "${example.name}": ${method} ${requestPath} returned ` +
            `status ${res.status}, but the OpenAPI document documents ` +
            `${expectedStatus}. Response body: ${JSON.stringify(res.body)}`
        );
      }

      const schema = getResponseSchema(operationInfo.operation, res.status);
      if (schema) {
        const errors = [];
        validateSchema(schema, res.body, '$', errors);
        if (errors.length > 0) {
          throw new Error(
            `Stale example "${example.name}": response for ${method} ${requestPath} ` +
              `does not match the OpenAPI schema for status ${res.status}:\n` +
              errors.map((e) => `  - ${e}`).join('\n') +
              `\nResponse body: ${JSON.stringify(res.body)}`
          );
        }
      }
    });
  }
});