const MAX_JOBS = 256;
const MATRIX_EXPRESSION = /\$\{\{\s*matrix\.([\w.-]+)\s*\}\}/g;
const EXPRESSION = '${{';
const scalar = value => ['string', 'number', 'boolean'].includes(typeof value) && !String(value).includes(EXPRESSION);
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const simpleRecord = value => record(value) && Object.values(value).every(scalar);
const matches = (values, filter) => Object.entries(filter).every(([key, value]) => Object.hasOwn(values, key) && values[key] === value);

function expandMatrix(matrix) {
  if (!record(matrix)) return null;
  const { include = [], exclude = [], ...axes } = matrix;
  if (!Array.isArray(include) || !Array.isArray(exclude) || include.length > MAX_JOBS || exclude.length > MAX_JOBS ||
    !include.every(simpleRecord) || !exclude.every(simpleRecord)) return null;
  let rows = [Object.create(null)];
  for (const [key, values] of Object.entries(axes)) {
    if (!Array.isArray(values) || !values.length || rows.length * values.length > MAX_JOBS || !values.every(scalar)) return null;
    rows = rows.flatMap(row => values.map(value => ({ ...row, [key]: value })));
  }
  const originals = Object.keys(axes).length ? rows.filter(row => !exclude.some(filter => matches(row, filter))) : [];
  const included = originals.map(row => ({ ...row }));
  for (const addition of include) {
    let applied = false;
    for (const [index, row] of originals.entries()) {
      if (!Object.entries(addition).every(([key, value]) => !Object.hasOwn(row, key) || row[key] === value)) continue;
      included[index] = { ...included[index], ...addition };
      applied = true;
    }
    if (!applied) included.push(addition);
  }
  return included.length <= MAX_JOBS ? included : null;
}

function namePart(name, job, explicitName) {
  const matrix = job?.strategy?.matrix;
  const template = !explicitName && matrix !== undefined ? `${name} (\${{ matrix.__variants }})` : name;
  let names = null;
  if (matrix === undefined && !template.includes(EXPRESSION)) names = [name];
  if (matrix !== undefined && explicitName) {
    const rows = expandMatrix(matrix);
    if (rows) {
      const rendered = rows.map(row => template.replace(MATRIX_EXPRESSION, (expression, key) => Object.hasOwn(row, key) ? String(row[key]) : expression));
      // Duplicate or dynamic labels do not identify a matrix variant reliably.
      if (!rendered.some(item => item.includes(EXPRESSION)) && new Set(rendered).size === rendered.length) names = rendered;
    }
  }
  return { template, names };
}

function nameParts(job) {
  return job.nameParts ?? [{ template: job.name, names: job.name.includes(EXPRESSION) ? null : [job.name] }];
}

function expectedNames(job) {
  let composed = [''];
  for (const { names } of nameParts(job)) {
    if (!names || composed.length * names.length > MAX_JOBS) return null;
    composed = composed.flatMap(prefix => names.map(name => prefix ? `${prefix} / ${name}` : name));
  }
  return composed;
}

function matchesPart(template, actual) {
  const parts = template.replace(MATRIX_EXPRESSION, '\0').split('\0');
  if (parts.length === 1) return template === actual;
  const prefix = parts[0];
  const suffix = parts.at(-1);
  if (!actual.startsWith(prefix) || !actual.endsWith(suffix)) return false;
  const end = actual.length - suffix.length;
  let cursor = prefix.length;
  for (const literal of parts.slice(1, -1)) {
    // Each substituted expression must consume a nonempty value. Choose the
    // earliest separator so the next expression has the most space available.
    const found = actual.indexOf(literal, cursor + 1);
    if (found <= cursor || found + literal.length >= end) return false;
    cursor = found + literal.length;
  }
  return cursor < end;
}

function matchesJob(job, actual) {
  if (typeof actual !== 'string') return false;
  const qualified = nameParts(job);
  if (qualified.length === 1 && qualified[0].names) return qualified[0].names.includes(actual);
  const parts = actual.split(' / ');
  return qualified.length === parts.length && qualified.every(({ template, names }, i) =>
    names ? names.includes(parts[i]) : matchesPart(template, parts[i]));
}

module.exports = { namePart, nameParts, expectedNames, matchesJob };
