import { describe, expect, it } from 'vitest'
import service from '../../../server/product-definitions/image-cc-service.js'

const {
  SOURCE_FILES,
  createSnapshot,
  publicSnapshot,
  applyProposal,
  createUnifiedDiff,
  expandEntries,
  matchingWildcard
} = service

function pretty(value) {
  return `${JSON.stringify(value, null, 2)}\n`
}

function fixtureFiles() {
  const files = Object.fromEntries(SOURCE_FILES.map(file => [file, pretty({})]))
  files['data/openshift/ps_modules.json'] = pretty({
    modules: {
      'openshift-ai': {
        components: {
          default: 'Default Component',
          override: {
            'quay.io/rhoai/a': { component: 'Pipelines', sub_component: 'Runtime' },
            'quay.io/rhoai/b': 'Pipelines',
            'quay.io/rhoai/empty': 'Model Serving',
            'rhoai/odh-agents-operator-rhel9': 'AgentOps',
            'quay.io/rhoai/*': 'Wildcard Component',
            'rhai/base-image-cpu-rhel9': 'AIPCC Ecosystems',
            'rhai/base-image-*-rhel9': 'AIPCC Ecosystems',
            'rhai/base-image-*-rhel10': 'AIPCC Ecosystems'
          }
        },
        default_cc: ['default-owner'],
        component_cc: {
          'quay.io/rhoai/a': ['alice', '+shared'],
          'quay.io/rhoai/b': ['bob'],
          'quay.io/rhoai/*': ['wildcard-owner']
        },
        private_tracker_cc: ['+private'],
        private_tracker_cc_component_override: {
          'quay.io/rhoai/a': ['security@example.com'],
          'quay.io/rhoai/empty': [],
          'rhoai/odh-agents-operator-rhel9': ['+rhoai', '+rhoai-agentops'],
          'rhai/base-image-*-rhel9': ['lmohanty', 'cheimes', 'emacchi', 'epacific', 'fzatlouk'],
          'rhai/base-image-*-rhel10': ['lmohanty', 'cheimes', 'emacchi', 'epacific', 'fzatlouk']
        }
      }
    }
  })
  files['data/openshift/cc_lists.json'] = pretty({
    cc_list_aliases: {
      shared: ['carol', 'dave@example.com'],
      private: ['sec-user'],
      rhoai: ['jkoehler', 'lphiri', 'ugiordan'],
      'rhoai-agentops': ['dsaridak', 'czaccari', 'ibaranau']
    }
  })
  files['data/platforms/validated-ai-models.json'] = pretty({
    'validated-ai-models': {
      components: { default: 'Validated Models', override: { 'registry/model': 'Validated Models' } },
      default_cc: [],
      component_cc: {},
      private_tracker_cc: [],
      private_tracker_cc_component_override: {}
    }
  })
  files['data/platforms/rhel-ai.json'] = pretty({
    modules: {
      'rhel-ai': {
        components: { default: 'RHEL AI', override: {} },
        default_cc: ['rhel-owner'],
        component_cc: {},
        private_tracker_cc: [],
        private_tracker_cc_component_override: {}
      },
      'rhel-ai-3': {
        components: { default: 'RHEL AI 3', override: { 'registry/rhel-ai-3': 'RHEL AI 3' } },
        default_cc: ['+platform'],
        component_cc: {},
        private_tracker_cc: ['platform-sec'],
        private_tracker_cc_component_override: {}
      }
    }
  })
  files['data/platforms/cc_lists.json'] = pretty({ cc_list_aliases: { platform: ['platform-user'] } })
  return files
}

function snapshot() {
  return createSnapshot(fixtureFiles(), 'abc123def456', '2026-12-18T10:00:00.000Z')
}

describe('Product Definitions image-to-CC source service', () => {
  it('builds exact, wildcard and module fallback rows with wildcard entries', () => {
    const result = snapshot()
    const a = result.rows.find(row => row.image === 'quay.io/rhoai/a')
    const b = result.rows.find(row => row.image === 'quay.io/rhoai/b')
    const empty = result.rows.find(row => row.image === 'quay.io/rhoai/empty')
    const baseRhel9 = result.rows.find(row => row.image === 'rhai/base-image-*-rhel9')
    const baseRhel10 = result.rows.find(row => row.image === 'rhai/base-image-*-rhel10')
    const model = result.rows.find(row => row.image === 'registry/model')
    const openshiftModule = result.modules.find(module => module.id === 'openshift-ai')

    expect(openshiftModule).toMatchObject({ imageCount: 5, wildcardCount: 3 })
    expect(result.rows.filter(row => row.image === 'rhai/base-image-*-rhel9')).toHaveLength(1)
    expect(result.rows.filter(row => row.image === 'rhai/base-image-*-rhel10')).toHaveLength(1)
    expect(a.jiraComponentDisplay).toBe('Pipelines / Runtime')
    expect(a.cc.nonEmbargoed.sourceType).toBe('image override')
    expect(a.cc.nonEmbargoed.expandedPeople).toEqual(['alice', 'carol', 'dave@example.com'])
    expect(a.cc.embargoed.storedValue).toEqual(['security@example.com'])
    expect(b.cc.embargoed.sourceType).toBe('module default')
    expect(b.cc.embargoed.expandedPeople).toEqual(['sec-user'])
    expect(empty.cc.nonEmbargoed.sourceType).toBe('wildcard quay.io/rhoai/*')
    expect(baseRhel9).toMatchObject({
      isWildcard: true,
      jiraComponentDisplay: 'AIPCC Ecosystems',
      componentSource: 'wildcard override'
    })
    expect(baseRhel9.cc.embargoed.sourceType).toBe('wildcard override')
    expect(baseRhel9.cc.embargoed.storedValue).toEqual(['lmohanty', 'cheimes', 'emacchi', 'epacific', 'fzatlouk'])
    expect(baseRhel9.cc.embargoed.expandedPeople).toEqual(['lmohanty', 'cheimes', 'emacchi', 'epacific', 'fzatlouk'])
    expect(baseRhel9.cc.nonEmbargoed.sourceType).toBe('module default')
    expect(baseRhel9.cc.nonEmbargoed.storedValue).toEqual(['default-owner'])
    expect(baseRhel9.cc.embargoed.sourceLocation.url).toContain('/blob/abc123def456/data/openshift/ps_modules.json#L')
    expect(baseRhel10.isWildcard).toBe(true)
    expect(model.cc.nonEmbargoed.storedValue).toEqual([])
  })

  it('preserves empty overrides and emits immutable source-line links', () => {
    const result = snapshot()
    const empty = result.rows.find(row => row.image === 'quay.io/rhoai/empty')
    expect(empty.cc.embargoed.storedValue).toEqual([])
    expect(empty.cc.embargoed.sourceType).toBe('image override')
    expect(empty.cc.embargoed.sourceLocation.url).toContain('/blob/abc123def456/data/openshift/ps_modules.json#L')
    expect(empty.cc.embargoed.sourceLocation.line).toBeGreaterThan(1)
    expect(publicSnapshot(result)).not.toHaveProperty('_internal')

    const moved = createSnapshot(fixtureFiles(), 'new789sha')
    expect(moved.rows.find(row => row.image === 'quay.io/rhoai/empty').cc.embargoed.sourceLocation.url)
      .toContain('/blob/new789sha/')
  })

  it('expands the AgentOps embargoed image override from the latest alias snapshot', () => {
    const result = snapshot()
    const agentOps = result.rows.find(row => row.image === 'rhoai/odh-agents-operator-rhel9')

    expect(agentOps.jiraComponentDisplay).toBe('AgentOps')
    expect(agentOps.cc.embargoed.sourceType).toBe('image override')
    expect(agentOps.cc.embargoed.storedValue).toEqual(['+rhoai', '+rhoai-agentops'])
    expect(agentOps.cc.embargoed.expandedPeople).toEqual([
      'jkoehler', 'lphiri', 'ugiordan', 'dsaridak', 'czaccari', 'ibaranau'
    ])
    expect(agentOps.cc.nonEmbargoed.storedValue).toEqual(['default-owner'])
  })

  it('uses the most specific wildcard and supports fnmatch character classes', () => {
    expect(matchingWildcard({ 'image-*': 1, 'image-prod-*': 2 }, 'image-prod-api')).toBe('image-prod-*')
    expect(matchingWildcard({ 'image-[ab]': 1 }, 'image-b')).toBe('image-[ab]')
  })

  it('expands nested aliases without duplicating people and reports cycles', () => {
    const aliases = {
      '+one': { entries: ['alice', '+two'] },
      '+two': { entries: ['alice', '+one'] }
    }
    const expanded = expandEntries(['+one'], aliases)
    expect(expanded.people).toEqual(['alice'])
    expect(expanded.cycles).toHaveLength(1)
  })

  it('minimally updates one image override', () => {
    const files = fixtureFiles()
    const result = createSnapshot(files, 'abc123')
    const change = applyProposal(result, files, {
      scope: 'image', mode: 'nonEmbargoed', module: 'openshift-ai', image: 'quay.io/rhoai/a',
      jiraComponent: 'Pipelines / Runtime', entries: ['new-owner']
    })

    expect(JSON.parse(change.content).modules['openshift-ai'].component_cc['quay.io/rhoai/a']).toEqual(['new-owner'])
    expect(JSON.parse(change.content).modules['openshift-ai'].component_cc['quay.io/rhoai/b']).toEqual(['bob'])
    expect(change.affectedImages).toEqual(['quay.io/rhoai/a'])
    expect(change.content).toContain('"quay.io/rhoai/b": [')
  })

  it('minimally updates an existing wildcard override without creating a concrete key', () => {
    const files = fixtureFiles()
    const result = createSnapshot(files, 'abc123')
    const change = applyProposal(result, files, {
      scope: 'image', mode: 'embargoed', module: 'openshift-ai', image: 'rhai/base-image-*-rhel9',
      jiraComponent: 'AIPCC Ecosystems', entries: ['new-security-owner']
    })
    const updated = JSON.parse(change.content).modules['openshift-ai'].private_tracker_cc_component_override

    expect(updated['rhai/base-image-*-rhel9']).toEqual(['new-security-owner'])
    expect(updated['rhai/base-image-cpu-rhel9']).toBeUndefined()
    expect(updated['rhai/base-image-*-rhel10']).toEqual(['lmohanty', 'cheimes', 'emacchi', 'epacific', 'fzatlouk'])
    expect(change.affectedImages).toEqual(['rhai/base-image-*-rhel9'])
  })

  it('updates all concrete images sharing a Jira component', () => {
    const files = fixtureFiles()
    const result = createSnapshot(files, 'abc123')
    const change = applyProposal(result, files, {
      scope: 'component', mode: 'embargoed', module: 'openshift-ai', image: 'rhai/base-image-cpu-rhel9',
      jiraComponent: 'AIPCC Ecosystems', entries: ['component-security']
    })
    const updated = JSON.parse(change.content).modules['openshift-ai'].private_tracker_cc_component_override
    expect(updated['rhai/base-image-cpu-rhel9']).toEqual(['component-security'])
    expect(updated['rhai/base-image-*-rhel9']).toEqual(['lmohanty', 'cheimes', 'emacchi', 'epacific', 'fzatlouk'])
    expect(updated['rhai/base-image-*-rhel10']).toEqual(['lmohanty', 'cheimes', 'emacchi', 'epacific', 'fzatlouk'])
    expect(change.affectedImages).toEqual(['rhai/base-image-cpu-rhel9'])
  })

  it('updates module defaults and existing aliases in their owning files', () => {
    const files = fixtureFiles()
    const result = createSnapshot(files, 'abc123')
    const moduleChange = applyProposal(result, files, {
      scope: 'module', mode: 'embargoed', module: 'openshift-ai', image: 'quay.io/rhoai/a',
      jiraComponent: 'Pipelines / Runtime', entries: ['module-security']
    })
    expect(JSON.parse(moduleChange.content).modules['openshift-ai'].private_tracker_cc).toEqual(['module-security'])

    const aliasChange = applyProposal(result, files, {
      scope: 'alias', mode: 'nonEmbargoed', alias: '+shared', entries: ['alias-owner']
    })
    expect(aliasChange.sourceFile).toBe('data/openshift/cc_lists.json')
    expect(JSON.parse(aliasChange.content).cc_list_aliases.shared).toEqual(['alias-owner'])
    expect(aliasChange.aliasReferences.some(ref => ref.image === 'quay.io/rhoai/a')).toBe(true)
  })

  it('rejects duplicate values and unknown aliases', () => {
    const files = fixtureFiles()
    const result = createSnapshot(files, 'abc123')
    const base = { scope: 'image', mode: 'nonEmbargoed', module: 'openshift-ai', image: 'quay.io/rhoai/a', jiraComponent: 'Pipelines / Runtime' }
    expect(() => applyProposal(result, files, { ...base, entries: ['alice', 'alice'] })).toThrow('duplicates')
    expect(() => applyProposal(result, files, { ...base, entries: ['+missing'] })).toThrow('Unknown alias')
  })

  it('creates a focused unified diff', () => {
    const diff = createUnifiedDiff('file.json', '{\n  "a": 1,\n  "b": 2\n}\n', '{\n  "a": 9,\n  "b": 2\n}\n')
    expect(diff).toContain('--- a/file.json')
    expect(diff).toContain('-  "a": 1,')
    expect(diff).toContain('+  "a": 9,')
  })
})
