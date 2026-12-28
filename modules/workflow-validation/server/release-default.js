const RELEASE_REGISTRY = 'releases/registry.json';
const DAY_MS = 24 * 60 * 60 * 1000;

function selectReleaseDefault(registry, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  let selected = null;
  let lastGaDate = null;
  const releases = Array.isArray(registry?.releases) ? registry.releases : [];
  for (const release of releases) {
    // Each EA and patch has its own registry row. Use the primary GA per family.
    const family = /^rhoai-(\d{1,8}\.\d{1,8})(?:\.0)?(?:[.-]ga)?$/i.exec(release?.id || '')?.[1];
    const gaDate = release?.milestones?.ga ?? release?.milestones?.gaDate;
    if (!family || typeof gaDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(gaDate)) continue;
    const date = new Date(gaDate);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== gaDate) continue;
    if (gaDate < today) {
      if (!lastGaDate || gaDate > lastGaDate) lastGaDate = gaDate;
      continue;
    }
    if (release.state === 'archived') continue;
    if (!selected || gaDate < selected.gaDate ||
      (gaDate === selected.gaDate && family.localeCompare(selected.family, 'en', { numeric: true }) > 0)) {
      selected = { family, gaDate };
    }
  }
  if (!selected) return null;
  // A release stays current through its GA date in UTC.
  const switchDate = lastGaDate ? new Date(Date.parse(lastGaDate) + DAY_MS).toISOString().slice(0, 10) : null;
  return { ...selected, switchDate };
}

module.exports = { RELEASE_REGISTRY, selectReleaseDefault };
