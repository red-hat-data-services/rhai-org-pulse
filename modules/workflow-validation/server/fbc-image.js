/** Read the catalog observation kept beside the operator image. */
const { createHash } = require('node:crypto');

const FBC_RUN_KEY = 'fbc_fragment.run_key';
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const REFERENCE = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]*(?:@sha256:[a-f0-9]{64})?$/;
const REASON = /^[a-z][a-z0-9_]{0,63}$/;

function fbcRunKey(suite, invocationId) {
  return createHash('sha256').update(JSON.stringify([suite, invocationId]), 'utf8').digest('hex');
}

function latestFbcObservation(executionField) {
  return { top_hits: {
    size: 1,
    sort: [{ 'fbc_fragment.observed_at': { order: 'desc', missing: '_last', unmapped_type: 'date' } },
      { [executionField]: 'asc' }],
    _source: ['telemetry_suite', 'invocation_id', 'fbc_fragment']
  } };
}

function exactKeyword(fields, name) {
  return [`${name}.keyword`, name].find(field => {
    const keyword = fields?.[field]?.keyword;
    return keyword?.searchable && keyword.aggregatable;
  });
}

/** Normalize explicit-zone ISO timestamps and reject invalid calendar days. */
function normalizeImageTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)) return null;
  const day = value.slice(0, 10), midnight = Date.parse(`${day}T00:00:00Z`), timestamp = Date.parse(value);
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== day || !Number.isFinite(timestamp)) return null;
  return new Date(timestamp).toISOString();
}

function unavailable(reason, observedAt = null) {
  return { status: 'unavailable', reference: null, digest: null, provenance: null, reason, observedAt };
}

function readFbcFragment(hit, row, key) {
  const source = hit?._source, fragment = source?.fbc_fragment;
  const invalid = () => unavailable('invalid_fbc_observation');
  if (source?.telemetry_suite !== row.suite || source?.invocation_id !== row.invocationId
    || fragment?.run_key !== key) return invalid();
  const { status, reference, digest, provenance } = fragment;
  const observedAt = normalizeImageTimestamp(fragment.observed_at);
  const reason = fragment.reason ?? null;
  if (!observedAt || (reason !== null && (typeof reason !== 'string' || !REASON.test(reason)))) return invalid();
  if (status === 'unavailable') {
    return reference == null && digest == null && provenance == null && reason
      ? unavailable(reason, observedAt) : invalid();
  }
  if (typeof reference !== 'string' || reference.length > 512 || !REFERENCE.test(reference)
    || reference.includes('://') || !reference.includes('/')) return invalid();
  const refDigest = reference.split('@')[1] ?? null;
  if (digest != null && (typeof digest !== 'string' || !DIGEST.test(digest))) return invalid();
  if ((digest ?? null) !== refDigest) return invalid();
  const verified = status === 'verified' && provenance === 'installation_record' && refDigest;
  const observed = status === 'observed' && provenance === 'catalog_source';
  return verified || observed ? { status, reference, digest: refDigest, provenance, reason, observedAt } : invalid();
}

module.exports = { FBC_RUN_KEY, fbcRunKey, latestFbcObservation, exactKeyword, normalizeImageTimestamp, readFbcFragment };
