/**
 * Strict score ownership boundary for the independent ENGINE and GEMINI systems.
 * A score is selectable only when the record has one unambiguous, positive owner.
 * Aggregate containers may hold separately-owned children, but parent/child
 * ownership contradictions invalidate the affected selection.
 */
function validScore(value) {
  if (typeof value === 'string' && value.trim() === '') return null;
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 20 ? n : null;
}

function normalizeOwner(value) {
  const normalized = String(value ?? '').trim().toUpperCase();
  return normalized === 'ENGINE' || normalized === 'GEMINI' ? normalized : null;
}

function sourceOwner(value) {
  const source = String(value ?? '').trim().toUpperCase();
  if (source === 'ENGINE_INDEPENDENT') return 'ENGINE';
  if (source === 'GEMINI' || source.includes('GEMINI')) return 'GEMINI';
  return null;
}

function ownership(data) {
  if (!data || typeof data !== 'object') return { system: null, conflict: false };
  const markers = [
    data.system,
    data.signalOrigin,
    data.sourceSystem,
    data.origin,
    sourceOwner(data.source),
  ].map(normalizeOwner).filter(Boolean);
  const unique = [...new Set(markers)];
  return { system: unique.length === 1 ? unique[0] : null, conflict: unique.length > 1 };
}

export function identifyScoreSystem(data) {
  const owner = ownership(data);
  return owner.conflict ? null : owner.system;
}

function nestedRecord(data, requested) {
  return data?.systems?.[requested.toLowerCase()] ||
    data?.systemResults?.[requested] || null;
}

function selectFromOwnedRecord(data, requested, parentOwner = null) {
  const own = ownership(data);
  if (own.conflict) return null;
  if (own.system && own.system !== requested) return null;
  if (parentOwner && own.system && parentOwner !== own.system) return null;

  // A nested record must have its own positive owner unless its parent is an
  // explicitly-owned system record and the child does not contradict it.
  const effectiveOwner = own.system || parentOwner;
  if (effectiveOwner !== requested) return null;

  const nested = nestedRecord(data, requested);
  if (nested && nested !== data) {
    const childOwner = ownership(nested);
    if (childOwner.conflict) return null;
    if (own.system && childOwner.system && own.system !== childOwner.system) return null;
    const nestedScore = selectFromOwnedRecord(nested, requested, own.system || parentOwner);
    if (nestedScore !== null) return nestedScore;
  }

  const aliases = requested === 'GEMINI'
    ? [data.geminiScore20, data.geminiScore, data.score20Gemini]
    : [data.engineScore20];
  for (const value of aliases) {
    const score = validScore(value);
    if (score !== null) return score;
  }

  for (const value of [data.score20, data.score?.total]) {
    const score = validScore(value);
    if (score !== null) return score;
  }
  return null;
}

export function selectSystemScore(data, system = 'ENGINE') {
  if (!data || typeof data !== 'object') return null;
  const requested = String(system ?? '').trim().toUpperCase();
  if (requested !== 'ENGINE' && requested !== 'GEMINI') return null;

  const parent = ownership(data);
  if (parent.conflict) return null;
  // A positively-owned record cannot be reinterpreted as the other system,
  // even if it happens to contain that system's named score alias.
  if (parent.system && parent.system !== requested) return null;

  const nested = nestedRecord(data, requested);
  if (nested && nested !== data) {
    const child = ownership(nested);
    if (child.conflict) return null;
    if (parent.system && child.system && parent.system !== child.system) return null;
    const nestedScore = selectFromOwnedRecord(nested, requested, parent.system);
    if (nestedScore !== null) return nestedScore;
  }

  return selectFromOwnedRecord(data, requested, null);
}

/** Return only a breakdown whose record ownership matches the requested system. */
export function selectSystemBreakdown(data, system = 'ENGINE') {
  if (!data || typeof data !== 'object') return null;
  const requested = String(system ?? '').trim().toUpperCase();
  if (requested !== 'ENGINE' && requested !== 'GEMINI') return null;
  const parent = ownership(data);
  if (parent.conflict || (parent.system && parent.system !== requested)) return null;
  const nested = nestedRecord(data, requested);
  if (nested && nested !== data) {
    const child = ownership(nested);
    if (child.conflict || (parent.system && child.system && parent.system !== child.system)) return null;
    const result = selectSystemBreakdown(nested, requested);
    if (result) return result;
  }
  if ((parent.system || null) !== requested) return null;
  if (requested === 'GEMINI') return data.geminiScoreBreakdown || null;
  return data.engineScoreBreakdown || data.scoreBreakdown || data.score?.breakdown || null;
}
