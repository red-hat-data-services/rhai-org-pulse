'use strict'

const jsonSourceMap = require('json-source-map')

const GITLAB_ORIGIN = 'https://gitlab.cee.redhat.com'
const PROJECT_PATH = 'prodsec/product-definitions'
const MASTER_BRANCH = 'master'

const SOURCE_DEFINITIONS = [
  {
    file: 'data/openshift/ps_modules.json',
    aliasesFile: 'data/openshift/cc_lists.json',
    modules: ['openshift-ai']
  },
  {
    file: 'data/platforms/validated-ai-models.json',
    aliasesFile: 'data/platforms/cc_lists.json',
    modules: ['validated-ai-models']
  },
  {
    file: 'data/platforms/rhel-ai.json',
    aliasesFile: 'data/platforms/cc_lists.json',
    modules: ['rhel-ai', 'rhel-ai-3']
  }
]

const SOURCE_FILES = [...new Set(SOURCE_DEFINITIONS.flatMap(source => [source.file, source.aliasesFile]))]
const CC_MODES = {
  nonEmbargoed: {
    overrideField: 'component_cc',
    defaultField: 'default_cc',
    label: 'Non-embargoed CC'
  },
  embargoed: {
    overrideField: 'private_tracker_cc_component_override',
    defaultField: 'private_tracker_cc',
    label: 'Embargoed CC'
  }
}

function escapePointerPart(value) {
  return String(value).replace(/~/g, '~0').replace(/\//g, '~1')
}

function pointerJoin(base, key) {
  return `${base}/${escapePointerPart(key)}`
}

function looksLikeModule(value) {
  return !!(value && typeof value === 'object' && !Array.isArray(value) && (
    value.components || value.default_cc || value.component_cc ||
    value.private_tracker_cc || value.private_tracker_cc_component_override
  ))
}

function locateModule(document, moduleId) {
  const queue = [{ value: document, pointer: '', depth: 0 }]
  const seen = new Set()

  while (queue.length) {
    const current = queue.shift()
    const value = current.value
    if (!value || typeof value !== 'object' || seen.has(value) || current.depth > 8) continue
    seen.add(value)

    if (!Array.isArray(value)) {
      if (Object.prototype.hasOwnProperty.call(value, moduleId) && looksLikeModule(value[moduleId])) {
        return { value: value[moduleId], pointer: pointerJoin(current.pointer, moduleId) }
      }
      if ((value.name === moduleId || value.id === moduleId || value.module === moduleId || value.ps_module === moduleId) && looksLikeModule(value)) {
        return { value, pointer: current.pointer }
      }
    }

    for (const [key, child] of Object.entries(value)) {
      if (child && typeof child === 'object') {
        queue.push({ value: child, pointer: pointerJoin(current.pointer, key), depth: current.depth + 1 })
      }
    }
  }

  throw new Error(`Module ${moduleId} was not found in its configured source file`)
}

function locateAliasMap(document) {
  const candidates = ['cc_list_aliases', 'cc_lists', 'aliases', 'lists']
  for (const key of candidates) {
    if (document && document[key] && typeof document[key] === 'object' && !Array.isArray(document[key])) {
      return { value: document[key], pointer: `/${escapePointerPart(key)}` }
    }
  }
  return { value: document || {}, pointer: '' }
}

function normalizeList(value) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) && typeof value === 'object') {
    value = value.members || value.entries || value.users || value.cc || []
  }
  return (Array.isArray(value) ? value : [value]).map(item => String(item).trim()).filter(Boolean)
}

function isWildcard(pattern) {
  return /[*?[]/.test(pattern)
}

function globToRegExp(pattern) {
  let output = '^'
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index]
    if (char === '*') {
      output += '.*'
    } else if (char === '?') {
      output += '.'
    } else if (char === '[') {
      const end = pattern.indexOf(']', index + 1)
      if (end === -1) {
        output += '\\['
      } else {
        let body = pattern.slice(index + 1, end)
        if (body.startsWith('!')) body = `^${body.slice(1)}`
        else if (body.startsWith('^')) body = `\\${body}`
        output += `[${body}]`
        index = end
      }
    } else {
      output += char.replace(/[\\^$+.|(){}]/g, '\\$&')
    }
  }
  return new RegExp(`${output}$`)
}

function matchingWildcard(map, image) {
  return Object.keys(map || {})
    .filter(key => isWildcard(key) && globToRegExp(key).test(image))
    .sort((a, b) => (b.length - a.length) || a.localeCompare(b))[0] || null
}

function resolveMapValue(map, image, fallback, pointers) {
  if (map && Object.prototype.hasOwnProperty.call(map, image)) {
    return {
      value: map[image],
      key: image,
      pointer: pointerJoin(pointers.override, image),
      sourceType: isWildcard(image) ? 'wildcard override' : 'image override'
    }
  }
  const wildcard = isWildcard(image) ? null : matchingWildcard(map, image)
  if (wildcard) {
    return { value: map[wildcard], key: wildcard, pointer: pointerJoin(pointers.override, wildcard), sourceType: `wildcard ${wildcard}` }
  }
  return { value: fallback, key: null, pointer: pointers.fallback, sourceType: 'module default' }
}

function componentDisplay(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const component = value.component || value.name || value.value || 'Unassigned'
    const subComponent = value.sub_component || value.subComponent || null
    return {
      component: String(component),
      subComponent: subComponent ? String(subComponent) : null,
      display: subComponent ? `${component} / ${subComponent}` : String(component)
    }
  }
  const component = value === undefined || value === null || value === '' ? 'Unassigned' : String(value)
  return { component, subComponent: null, display: component }
}

function sourceLocation(source, pointer, commitSha) {
  const mapped = source.pointers[pointer]
  const position = mapped && (mapped.value || mapped.key)
  if (!position) return null
  const line = position.line + 1
  return {
    file: source.file,
    line,
    pointer,
    url: `${GITLAB_ORIGIN}/${PROJECT_PATH}/-/blob/${encodeURIComponent(commitSha)}/${source.file}#L${line}`
  }
}

function normalizeAliasName(value) {
  return String(value).startsWith('+') ? String(value) : `+${value}`
}

function buildAliases(sources, commitSha) {
  const aliases = {}
  for (const source of sources) {
    if (!source.isAliasSource) continue
    const located = locateAliasMap(source.data)
    for (const [rawName, rawEntries] of Object.entries(located.value)) {
      const name = normalizeAliasName(rawName)
      if (aliases[name]) throw new Error(`Alias ${name} is defined more than once`)
      const pointer = pointerJoin(located.pointer, rawName)
      aliases[name] = {
        name,
        rawName,
        entries: normalizeList(rawEntries),
        sourceLocation: sourceLocation(source, pointer, commitSha),
        sourceFile: source.file,
        pointer
      }
    }
  }
  return aliases
}

function expandEntries(entries, aliases, stack = []) {
  const people = []
  const cycles = []
  const unknownAliases = []

  for (const entry of normalizeList(entries)) {
    if (!entry.startsWith('+')) {
      if (!people.includes(entry)) people.push(entry)
      continue
    }
    const alias = aliases[entry]
    if (!alias) {
      unknownAliases.push(entry)
      continue
    }
    if (stack.includes(entry)) {
      cycles.push([...stack, entry])
      continue
    }
    const expanded = expandEntries(alias.entries, aliases, [...stack, entry])
    for (const person of expanded.people) if (!people.includes(person)) people.push(person)
    cycles.push(...expanded.cycles)
    unknownAliases.push(...expanded.unknownAliases)
  }

  return {
    people,
    cycles,
    unknownAliases: [...new Set(unknownAliases)]
  }
}

function buildAliasDetails(entries, aliases) {
  return normalizeList(entries)
    .filter(entry => entry.startsWith('+'))
    .map(name => {
      const alias = aliases[name]
      return alias ? {
        name,
        entries: alias.entries,
        expandedPeople: expandEntries(alias.entries, aliases).people,
        sourceLocation: alias.sourceLocation
      } : { name, entries: [], expandedPeople: [], sourceLocation: null, missing: true }
    })
}

function parseSource(file, raw, isAliasSource = false) {
  const parsed = jsonSourceMap.parse(raw)
  return { file, raw, data: parsed.data, pointers: parsed.pointers, isAliasSource }
}

function createSnapshot(rawFiles, commitSha, fetchedAt = new Date().toISOString()) {
  const aliasFiles = new Set(SOURCE_DEFINITIONS.map(source => source.aliasesFile))
  const parsedSources = SOURCE_FILES.map(file => {
    if (typeof rawFiles[file] !== 'string') throw new Error(`Missing source file ${file}`)
    return parseSource(file, rawFiles[file], aliasFiles.has(file))
  })
  const byFile = Object.fromEntries(parsedSources.map(source => [source.file, source]))
  const aliases = buildAliases(parsedSources, commitSha)
  const modules = []
  const rows = []

  for (const definition of SOURCE_DEFINITIONS) {
    const source = byFile[definition.file]
    for (const moduleId of definition.modules) {
      const located = locateModule(source.data, moduleId)
      const moduleValue = located.value
      const components = moduleValue.components || {}
      const componentOverrides = components.override || {}
      const concreteImages = new Set()
      const wildcardImages = new Set()

      for (const field of ['override', 'component_cc', 'private_tracker_cc_component_override']) {
        const map = field === 'override' ? componentOverrides : (moduleValue[field] || {})
        for (const key of Object.keys(map)) {
          if (isWildcard(key)) wildcardImages.add(key)
          else concreteImages.add(key)
        }
      }

      const moduleMeta = {
        id: moduleId,
        sourceFile: definition.file,
        aliasesFile: definition.aliasesFile,
        imageCount: concreteImages.size,
        wildcardCount: wildcardImages.size
      }
      modules.push(moduleMeta)

      const entries = [...concreteImages, ...wildcardImages].sort()
      for (const image of entries) {
        const componentResolved = resolveMapValue(
          componentOverrides,
          image,
          components.default,
          {
            override: pointerJoin(pointerJoin(located.pointer, 'components'), 'override'),
            fallback: pointerJoin(pointerJoin(located.pointer, 'components'), 'default')
          }
        )
        const jira = componentDisplay(componentResolved.value)
        const cc = {}

        for (const [mode, config] of Object.entries(CC_MODES)) {
          const override = moduleValue[config.overrideField] || {}
          const resolved = resolveMapValue(
            override,
            image,
            moduleValue[config.defaultField],
            {
              override: pointerJoin(located.pointer, config.overrideField),
              fallback: pointerJoin(located.pointer, config.defaultField)
            }
          )
          const entries = normalizeList(resolved.value)
          const expanded = expandEntries(entries, aliases)
          cc[mode] = {
            sourceType: resolved.sourceType,
            sourceKey: resolved.key,
            storedValue: entries,
            expandedPeople: expanded.people,
            unknownAliases: expanded.unknownAliases,
            aliasDetails: buildAliasDetails(entries, aliases),
            sourceLocation: sourceLocation(source, resolved.pointer, commitSha)
          }
        }

        rows.push({
          id: `${moduleId}:${image}`,
          module: moduleId,
          image,
          isWildcard: isWildcard(image),
          jiraComponent: jira.component,
          jiraSubComponent: jira.subComponent,
          jiraComponentDisplay: jira.display,
          componentSource: componentResolved.sourceType,
          componentSourceLocation: sourceLocation(source, componentResolved.pointer, commitSha),
          cc
        })
      }
    }
  }

  const aliasPayload = Object.fromEntries(Object.entries(aliases).map(([name, alias]) => [name, {
    name,
    entries: alias.entries,
    expandedPeople: expandEntries(alias.entries, aliases).people,
    sourceLocation: alias.sourceLocation,
    sourceFile: alias.sourceFile
  }]))

  return {
    source: {
      project: PROJECT_PATH,
      branch: MASTER_BRANCH,
      commitSha,
      fetchedAt
    },
    modules,
    rows,
    aliases: aliasPayload,
    filters: {
      modules: modules.map(module => module.id),
      jiraComponents: [...new Set(rows.map(row => row.jiraComponentDisplay))].sort()
    },
    _internal: { sources: byFile, aliases, moduleLocations: buildModuleLocations(byFile) }
  }
}

function buildModuleLocations(byFile) {
  const locations = {}
  for (const definition of SOURCE_DEFINITIONS) {
    const source = byFile[definition.file]
    for (const moduleId of definition.modules) {
      locations[moduleId] = { ...locateModule(source.data, moduleId), source }
    }
  }
  return locations
}

function publicSnapshot(snapshot) {
  const { _internal, ...payload } = snapshot
  return payload
}

function validateEntries(rawEntries, aliases) {
  if (!Array.isArray(rawEntries)) throw new Error('Replacement entries must be an array')
  if (rawEntries.length > 500) throw new Error('Replacement entries cannot exceed 500 values')
  const entries = rawEntries.map(entry => String(entry).trim())
  if (entries.some(entry => !entry || entry.length > 256 || /[\r\n\0]/.test(entry))) {
    throw new Error('Replacement entries contain an invalid value')
  }
  if (new Set(entries).size !== entries.length) throw new Error('Replacement entries contain duplicates')
  for (const entry of entries) {
    if (entry.startsWith('+') && !aliases[entry]) throw new Error(`Unknown alias ${entry}`)
  }
  return entries
}

function indentAt(raw, pos) {
  const start = raw.lastIndexOf('\n', Math.max(0, pos - 1)) + 1
  return (raw.slice(start, pos).match(/^\s*/) || [''])[0]
}

function formatValue(value, indent) {
  const formatted = JSON.stringify(value, null, 2)
  if (!formatted.includes('\n')) return formatted
  return formatted.split('\n').map((line, index) => index === 0 ? line : `${indent}${line}`).join('\n')
}

function setJsonPointer(raw, pointer, value, parentPointer, propertyName) {
  const parsed = jsonSourceMap.parse(raw)
  const existing = parsed.pointers[pointer]
  if (existing && existing.value && existing.valueEnd) {
    const indent = indentAt(raw, existing.value.pos)
    return raw.slice(0, existing.value.pos) + formatValue(value, indent) + raw.slice(existing.valueEnd.pos)
  }

  const parent = parsed.pointers[parentPointer]
  if (!parent || !parent.value || !parent.valueEnd) throw new Error(`Cannot locate JSON object at ${parentPointer}`)
  const parentValue = pointerValue(parsed.data, parentPointer)
  if (!parentValue || typeof parentValue !== 'object' || Array.isArray(parentValue)) {
    throw new Error(`JSON value at ${parentPointer} is not an object`)
  }
  const closePos = parent.valueEnd.pos - 1
  const parentIndent = indentAt(raw, parent.value.pos)
  const childIndent = `${parentIndent}  `
  const property = `${JSON.stringify(propertyName)}: ${formatValue(value, childIndent)}`
  const keys = Object.keys(parentValue)
  const insertion = keys.length ? `,\n${childIndent}${property}` : `\n${childIndent}${property}\n${parentIndent}`
  return raw.slice(0, closePos) + insertion + raw.slice(closePos)
}

function pointerValue(data, pointer) {
  if (!pointer) return data
  const parts = pointer.split('/').slice(1).map(part => part.replace(/~1/g, '/').replace(/~0/g, '~'))
  return parts.reduce((value, part) => value == null ? undefined : value[part], data)
}

function ensureMapAndSet(raw, modulePointer, field, key, value) {
  let parsed = jsonSourceMap.parse(raw)
  const mapPointer = pointerJoin(modulePointer, field)
  if (!parsed.pointers[mapPointer]) {
    raw = setJsonPointer(raw, mapPointer, { [key]: value }, modulePointer, field)
    return raw
  }
  return setJsonPointer(raw, pointerJoin(mapPointer, key), value, mapPointer, key)
}

function normalizeProposal(proposal, snapshot) {
  if (!proposal || typeof proposal !== 'object') throw new Error('Proposal is required')
  const scope = proposal.scope
  if (!['image', 'component', 'module', 'alias'].includes(scope)) throw new Error('Invalid replacement scope')
  const mode = proposal.mode
  if (!CC_MODES[mode]) throw new Error('Invalid CC list mode')
  const entries = validateEntries(proposal.entries, snapshot._internal.aliases)
  return {
    scope,
    mode,
    module: String(proposal.module || ''),
    image: String(proposal.image || ''),
    jiraComponent: String(proposal.jiraComponent || ''),
    alias: proposal.alias ? normalizeAliasName(proposal.alias) : '',
    entries
  }
}

function collectAliasReferences(snapshot, aliasName) {
  const references = []
  for (const source of Object.values(snapshot._internal.sources)) {
    scanAliasReferences(source.data, aliasName, '', pointer => {
      const location = sourceLocation(source, pointer, snapshot.source.commitSha)
      references.push({
        file: source.file,
        pointer,
        line: location && location.line,
        url: location && location.url,
        ...referenceContext(snapshot, source.file, pointer)
      })
    })
  }
  return references
}

function scanAliasReferences(value, aliasName, pointer, onMatch) {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => {
      const entryPointer = pointerJoin(pointer, index)
      if (entry === aliasName) onMatch(entryPointer)
      else if (entry && typeof entry === 'object') scanAliasReferences(entry, aliasName, entryPointer, onMatch)
    })
    return
  }
  if (!value || typeof value !== 'object') return
  for (const [key, entry] of Object.entries(value)) {
    const entryPointer = pointerJoin(pointer, key)
    if (entry === aliasName) onMatch(entryPointer)
    else if (entry && typeof entry === 'object') scanAliasReferences(entry, aliasName, entryPointer, onMatch)
  }
}

function referenceContext(snapshot, file, pointer) {
  for (const [moduleId, location] of Object.entries(snapshot._internal.moduleLocations)) {
    if (location.source.file !== file || !pointer.startsWith(`${location.pointer}/`)) continue
    const relative = pointer.slice(location.pointer.length + 1).split('/').map(part => part.replace(/~1/g, '/').replace(/~0/g, '~'))
    const field = relative[0]
    const image = ['component_cc', 'private_tracker_cc_component_override'].includes(field) ? relative[1] : null
    const mode = field.startsWith('private_tracker') ? 'embargoed' : 'nonEmbargoed'
    return { module: moduleId, field, image, mode }
  }
  return { module: null, field: 'alias', image: null, mode: null }
}

function applyProposal(snapshot, rawFiles, rawProposal) {
  const proposal = normalizeProposal(rawProposal, snapshot)
  const files = { ...rawFiles }
  const affectedImages = []
  const before = []
  let sourceFile

  if (proposal.scope === 'alias') {
    const alias = snapshot._internal.aliases[proposal.alias]
    if (!alias) throw new Error(`Unknown alias ${proposal.alias}`)
    sourceFile = alias.sourceFile
    before.push(...alias.entries)
    files[sourceFile] = setJsonPointer(
      files[sourceFile],
      alias.pointer,
      proposal.entries,
      alias.pointer.slice(0, alias.pointer.lastIndexOf('/')),
      alias.rawName
    )
  } else {
    const location = snapshot._internal.moduleLocations[proposal.module]
    if (!location) throw new Error(`Unknown module ${proposal.module}`)
    sourceFile = location.source.file
    const config = CC_MODES[proposal.mode]
    const candidates = snapshot.rows.filter(row => row.module === proposal.module)
    let targets
    if (proposal.scope === 'image') {
      targets = candidates.filter(row => row.image === proposal.image)
    } else if (proposal.scope === 'component') {
      targets = candidates.filter(row => !row.isWildcard && row.jiraComponentDisplay === proposal.jiraComponent)
    } else {
      targets = []
    }

    if (proposal.scope === 'module') {
      const pointer = pointerJoin(location.pointer, config.defaultField)
      const current = normalizeList(pointerValue(location.source.data, pointer))
      before.push(...current)
      files[sourceFile] = setJsonPointer(files[sourceFile], pointer, proposal.entries, location.pointer, config.defaultField)
      affectedImages.push(...candidates.map(row => row.image))
    } else {
      if (!targets.length) throw new Error('No images match the requested replacement scope')
      before.push(...targets[0].cc[proposal.mode].storedValue)
      for (const row of targets) {
        files[sourceFile] = ensureMapAndSet(files[sourceFile], location.pointer, config.overrideField, row.image, proposal.entries)
        affectedImages.push(row.image)
      }
    }
  }

  const aliasReferences = proposal.scope === 'alias' ? collectAliasReferences(snapshot, proposal.alias) : []
  return {
    proposal,
    sourceFile,
    before: [...new Set(before)],
    after: proposal.entries,
    affectedImages,
    aliasReferences,
    content: files[sourceFile],
    originalContent: rawFiles[sourceFile]
  }
}

function createUnifiedDiff(file, before, after) {
  const oldLines = before.split('\n')
  const newLines = after.split('\n')
  let prefix = 0
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix++
  let suffix = 0
  while (
    suffix < oldLines.length - prefix && suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) suffix++
  const contextStart = Math.max(0, prefix - 3)
  const oldEnd = Math.min(oldLines.length, oldLines.length - suffix + 3)
  const newEnd = Math.min(newLines.length, newLines.length - suffix + 3)
  const output = [`--- a/${file}`, `+++ b/${file}`]
  output.push(`@@ -${contextStart + 1},${oldEnd - contextStart} +${contextStart + 1},${newEnd - contextStart} @@`)
  for (let index = contextStart; index < prefix; index++) output.push(` ${oldLines[index]}`)
  for (let index = prefix; index < oldLines.length - suffix; index++) output.push(`-${oldLines[index]}`)
  for (let index = prefix; index < newLines.length - suffix; index++) output.push(`+${newLines[index]}`)
  for (let index = oldLines.length - suffix; index < oldEnd; index++) output.push(` ${oldLines[index]}`)
  return output.join('\n')
}

function proposalWarnings(change) {
  const warnings = ['pd-mr-check.py was not run by Org Pulse; product-definitions CI remains authoritative.']
  if (change.proposal.scope !== 'alias') warnings.unshift('This replacement overrides the inherited CC list; entries are not merged with the default.')
  if (change.proposal.scope === 'alias') warnings.unshift(`Changing ${change.proposal.alias} affects ${change.aliasReferences.length} current image reference(s).`)
  return warnings
}

module.exports = {
  GITLAB_ORIGIN,
  PROJECT_PATH,
  MASTER_BRANCH,
  SOURCE_DEFINITIONS,
  SOURCE_FILES,
  CC_MODES,
  createSnapshot,
  publicSnapshot,
  applyProposal,
  createUnifiedDiff,
  proposalWarnings,
  collectAliasReferences,
  expandEntries,
  globToRegExp,
  matchingWildcard,
  locateModule,
  locateAliasMap,
  sourceLocation,
  validateEntries,
  setJsonPointer
}
