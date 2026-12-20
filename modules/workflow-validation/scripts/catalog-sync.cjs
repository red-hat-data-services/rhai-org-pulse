// Publish a complete snapshot of each live specs ref. Never execute repository files.
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { posix } = require('node:path');
const { EnvHttpProxyAgent, fetch: proxyFetch } = require('undici');
const yaml = require('js-yaml');

const INDEX = 'workflow-catalog-snapshots';
const SCHEMA_VERSION = '2.1';
const PROJECT = 'https://gitlab.cee.redhat.com/workflow-validation/rhoai-customer-workflows';
const RELEASE = /^rhoai-\d+(?:\.\d+)?$/;
const textFields = ['title', 'summary', 'description'];
const keywordFields = [
  'schema_version', 'kind', 'branch', 'branch_commit_sha', 'workflow_id', 'id_kind', 'workflow',
  'folder', 'primary_area', 'areas', 'surfaces', 'tags', 'suites', 'gate_excluded', 'target_rhoai_version',
  'requirements', 'task_plan_hash', 'definition_hash', 'branch_kind', 'sync_status'
];
const mapping = { mappings: { dynamic: 'strict', properties: {
  ...Object.fromEntries(textFields.map(field => [field, { type: 'text' }])),
  ...Object.fromEntries(keywordFields.map(field => [field, { type: 'keyword' }])),
  ...Object.fromEntries(['tasks_total', 'plans_total', 'workflow_count'].map(field => [field, { type: 'integer' }])),
  ...Object.fromEntries(['release_gate', 'has_committed_plan', 'is_default_branch'].map(field => [field, { type: 'boolean' }])),
  ...Object.fromEntries(['published_at', 'synced_at'].map(field => [field, { type: 'date' }])),
  source_url: { type: 'keyword', index: false },
  tasks: { type: 'object', enabled: false }
} } };

async function repositoryFiles(gitlab, commit) {
  const nodes = [];
  let page = 1;
  let batch;
  do {
    batch = await gitlab(`repository/tree?path=tests&recursive=true&per_page=100&ref=${commit}&page=${page++}`);
    nodes.push(...batch);
  } while (batch.length === 100);
  const specs = nodes.filter(node => node.type === 'blob' && /\.spec\.ts$/.test(node.path));
  const directories = new Set(specs.map(node => posix.dirname(node.path)));
  const inputs = nodes.filter(node => {
    if (node.type !== 'blob') return false;
    if (node.path === 'tests/support/spec-tags.json' || /\.spec\.ts$/.test(node.path)) return true;
    if (!/\.md$/i.test(node.path)) return false;
    const task = node.path.indexOf('/tasks/');
    return directories.has(task === -1 ? posix.dirname(node.path) : node.path.slice(0, task));
  });
  const files = new Map();
  // Read in bounded batches and use blob IDs from the pinned tree.
  for (let index = 0; index < inputs.length; index += 16) {
    await Promise.all(inputs.slice(index, index + 16).map(async node => {
      const blob = await gitlab(`repository/blobs/${node.id}`);
      if (blob.encoding !== 'base64' || typeof blob.content !== 'string') throw new Error('Invalid GitLab blob');
      files.set(node.path, Buffer.from(blob.content, 'base64').toString('utf8'));
    }));
  }
  return files;
}

function firstHeading(text) {
  return text.match(/^#\s+(.*)$/m)?.[1].trim().replace(/^Title:\s*/i, '');
}

function frontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return {};
  const catalogFields = match[1].split(/\r?\n(?=[^\s])/)
    .filter(field => /^(summary|description|target_rhoai_version|requirements):/.test(field));
  return catalogFields.length ? yaml.load(catalogFields.join('\n')) || {} : {};
}

function headingSection(text, heading) {
  const match = text.match(new RegExp(`^##\\s+${heading}\\s*\\r?\\n([\\s\\S]*?)(?=^#{1,2}\\s|$(?![\\s\\S]))`, 'm'));
  return match?.[1].trim() || '';
}

function parseTask(path, text, directory) {
  const filename = posix.basename(path);
  const ordinal = filename.match(/^(\d+)-/)?.[1];
  const relative = posix.relative(`${directory}/tasks`, posix.dirname(path));
  const context = headingSection(text, 'User Context');
  const field = name => context.match(new RegExp(`^-\\s+${name}:\\s*(.+)$`, 'mi'))?.[1].trim();
  return {
    plan: relative || 'Single plan', ordinal,
    title: firstHeading(text)?.replace(/^Task\s+\d+\s*[:–—-]\s*/i, '') || filename.replace(/^\d+-|\.md$/g, '').replaceAll('-', ' '),
    summary: headingSection(text, 'Summary'),
    role: field('User'), app: field('App')
  };
}

function hash(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

const list = value => Array.isArray(value) ? value.filter(entry => typeof entry === 'string') : [];
const string = value => typeof value === 'string' && value.trim() ? value.trim() : undefined;

function buildDefinitions(files, branch, project = PROJECT, now = new Date().toISOString()) {
  const registry = JSON.parse(files.get('tests/support/spec-tags.json') || '{}');
  const definitions = [];
  const ids = new Set();
  const paths = [...files.keys()].sort();
  const specs = paths.filter(path => /^tests\/[^/]+\/[^/]+\/(?:[^/]+\/)*[^/]+\.spec\.ts$/.test(path));
  for (const spec of specs) {
    const directory = posix.dirname(spec);
    const folder = directory.split('/')[1];
    const workflow = posix.basename(directory);
    const source = files.get(spec);
    const inline = source.match(/\b(?:export\s+)?const\s+meta\s*=\s*(\{[\s\S]*?^\s*\});/m)?.[1];
    const registered = registry.specs?.[spec.replace(/^tests\//, '')] || {};
    const meta = inline ? JSON.parse(inline) : registered;
    const stableId = inline ? string(meta.id) : undefined;
    const id = stableId || workflow;
    if (ids.has(id)) throw new Error(`Duplicate workflow ID ${id} on ${branch.name}`);
    ids.add(id);

    const stem = spec.replace(/\.spec\.ts$/, '');
    const referenced = source.match(/resolve\(\s*__dirname\s*,\s*['"]([^'"/]+\.md)['"]\s*\)/)?.[1];
    const doc = [referenced && `${directory}/${referenced}`, `${stem}.md`,
      ...paths.filter(path => posix.dirname(path) === directory && /\.md$/i.test(path) && !/\/README\.md$/i.test(path))]
      .find(path => path && files.has(path));
    const markdown = files.get(doc) || '';
    const metadata = frontmatter(markdown);
    const summary = string(metadata.summary);
    const description = string(metadata.description);
    if (branch.default && (!summary || !description || !stableId)) {
      throw new Error(`Incomplete catalog metadata for ${spec} on ${branch.name}`);
    }
    const tags = [...new Set([registry.folderTags?.[folder], ...list(meta.tags)].filter(Boolean))].sort();
    const taskPaths = paths.filter(path => path.startsWith(`${directory}/tasks/`)
      && /^\d+-.*\.md$/i.test(posix.basename(path)));
    const tasks = taskPaths.map(path => parseTask(path, files.get(path), directory));
    const title = firstHeading(markdown) || string(meta.title) || workflow.replace(/[-_]/g, ' ');
    const entry = {
      schema_version: SCHEMA_VERSION, kind: 'workflow', branch: branch.name, branch_commit_sha: branch.commit.id,
      workflow_id: id, id_kind: stableId ? 'stable' : 'derived', workflow, folder, title, summary, description,
      primary_area: string(meta.primaryArea), areas: list(meta.areas), surfaces: list(meta.surfaces), tags,
      suites: Object.entries(registry.suites || {}).filter(([, suite]) => tags.includes(suite.tag)).map(([name]) => name).sort(),
      release_gate: tags.includes('@release-gate'), gate_excluded: string(meta.gateExcluded),
      target_rhoai_version: metadata.target_rhoai_version == null ? undefined : String(metadata.target_rhoai_version),
      requirements: [...new Set([...list(meta.requirements), ...list(metadata.requirements), ...(tags.includes('@GPU') ? ['GPU nodes'] : [])])],
      tasks, tasks_total: tasks.length, plans_total: new Set(tasks.map(task => task.plan)).size,
      has_committed_plan: tasks.length > 0,
      task_plan_hash: hash(taskPaths.map(path => [posix.relative(directory, path), files.get(path)])),
      source_url: `${project}/-/blob/${branch.commit.id}/${(doc || spec).split('/').map(encodeURIComponent).join('/')}`, published_at: now
    };
    entry.definition_hash = hash([
      entry.title, entry.summary, entry.description, entry.primary_area, entry.areas, entry.surfaces, entry.tags,
      entry.suites, entry.requirements, entry.release_gate, entry.gate_excluded, entry.target_rhoai_version, hash(tasks)
    ]);
    definitions.push(entry);
  }
  if (!definitions.length) throw new Error(`No workflow specs found on ${branch.name}`);
  return definitions;
}

const headPath = branch => `${INDEX}/_doc/${encodeURIComponent(`head/${branch}`)}`;

async function ensureSnapshotIndex(opensearch) {
  const path = `${INDEX}/_mapping`;
  let current = await opensearch('GET', path, undefined, [404]);
  if (!current) {
    // Another publisher may create the index after the read. Verify its mapping before writing.
    await opensearch('PUT', INDEX, mapping, [400]);
    current = await opensearch('GET', path);
  }
  const indexes = Object.values(current);
  const installed = indexes[0]?.mappings;
  const compatible = indexes.length === 1 && installed?.dynamic === 'strict'
    && Object.entries(mapping.mappings.properties).every(([field, expected]) =>
      Object.entries(expected).every(([key, value]) => installed.properties?.[field]?.[key] === value));
  if (!compatible) throw new Error(`${INDEX} needs the strict mapping printed by --mapping`);
}

function writeGuard(head) {
  return head ? `if_seq_no=${head._seq_no}&if_primary_term=${head._primary_term}` : 'op_type=create';
}

async function publishBranch(branch, { gitlab, opensearch, project, readFiles = repositoryFiles }) {
  const path = headPath(branch.name);
  const previous = await opensearch('GET', path, undefined, [404]);
  const head = previous?._source;
  if (head?.branch_commit_sha === branch.commit.id && head.sync_status === 'ok') return 'unchanged';
  try {
    const files = await readFiles(gitlab, branch.commit.id);
    const now = new Date().toISOString();
    const docs = buildDefinitions(files, branch, project, now);
    const data = docs.flatMap(entry => [
      JSON.stringify({ index: { _id: `${branch.name}/${branch.commit.id}/${entry.workflow_id}` } }),
      JSON.stringify(entry)
    ]).join('\n') + '\n';
    const bulk = await opensearch('POST', `${INDEX}/_bulk?refresh=wait_for`, data);
    if (bulk.errors || bulk.items?.length !== docs.length) throw new Error('Snapshot upload was incomplete');
    // Check the current GitLab head again so a slow run cannot publish a superseded commit.
    const current = await gitlab(`repository/branches/${encodeURIComponent(branch.name)}`);
    if (current.commit.id !== branch.commit.id) return 'superseded before publishing';
    await opensearch('PUT', `${path}?refresh=wait_for&${writeGuard(previous)}`, {
      schema_version: SCHEMA_VERSION, kind: 'branch-head', branch: branch.name, branch_commit_sha: branch.commit.id,
      is_default_branch: branch.default, branch_kind: branch.default ? 'default' : 'release',
      workflow_count: docs.length, synced_at: now, sync_status: 'ok'
    });
    return `published ${docs.length} workflows`;
  } catch (error) {
    if (head?.sync_status === 'ok') {
      await opensearch('PUT', `${path}?refresh=wait_for&${writeGuard(previous)}`, {
        ...head, sync_status: 'failed'
      }, [409]).catch(() => {});
    }
    throw error;
  }
}

function gitLabClient(project, token) {
  const url = new URL(project);
  const api = `${url.origin}/api/v4/projects/${encodeURIComponent(url.pathname.slice(1))}`;
  const dispatcher = new EnvHttpProxyAgent();
  return async (path) => {
    const response = await proxyFetch(`${api}/${path}`, {
      dispatcher, headers: { 'PRIVATE-TOKEN': token }, redirect: 'error', signal: AbortSignal.timeout(90_000)
    });
    if (!response.ok) throw new Error(`GitLab ${path.split('?')[0]} returned HTTP ${response.status}`);
    return response.json();
  };
}

function searchClient(address, username, password) {
  const url = new URL(address);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Use a credential-free HTTPS OpenSearch URL');
  return async (method, path, body, ignored = []) => {
    const ndjson = typeof body === 'string';
    const response = await fetch(`${url.href.replace(/\/$/, '')}/${path}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(45_000),
      headers: {
        Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`,
        'Content-Type': ndjson ? 'application/x-ndjson' : 'application/json'
      },
      ...(body === undefined ? {} : { body: ndjson ? body : JSON.stringify(body) })
    });
    if (ignored.includes(response.status)) return null;
    if (!response.ok) throw new Error(`OpenSearch ${method} ${path.split('?')[0]} returned HTTP ${response.status}`);
    return response.json();
  };
}

async function main(env = process.env) {
  if (process.argv.includes('--mapping')) {
    process.stdout.write(JSON.stringify(mapping));
    return;
  }
  const project = PROJECT;
  const token = env.WORKFLOW_VALIDATION_GITLAB_TOKEN;
  const secretPath = env.WORKFLOW_CATALOG_PASSWORD_FILE;
  const password = secretPath ? readFileSync(secretPath, 'utf8').trim() : env.WORKFLOW_CATALOG_PASSWORD;
  if (!token || !env.WORKFLOW_CATALOG_URL || !env.WORKFLOW_CATALOG_USER || !password || !env.WORKFLOW_CATALOG_CLUSTER_UUID) {
    throw new Error('GitLab token, OpenSearch connection and explicit dev cluster identity are required');
  }
  const gitlab = gitLabClient(project, token);
  const opensearch = searchClient(env.WORKFLOW_CATALOG_URL, env.WORKFLOW_CATALOG_USER, password);
  const identity = await opensearch('GET', '');
  if (identity.cluster_uuid !== env.WORKFLOW_CATALOG_CLUSTER_UUID) throw new Error('OpenSearch cluster identity does not match the dev deployment');
  await ensureSnapshotIndex(opensearch);
  const branches = [];
  let offset = 1;
  let batch;
  do {
    batch = await gitlab(`repository/branches?per_page=100&page=${offset++}`);
    branches.push(...batch.filter(branch => branch.default || RELEASE.test(branch.name)));
  } while (batch.length === 100);
  if (!branches.some(branch => branch.default)) throw new Error('No default specs branch found');
  let failed = false;
  for (const branch of branches) {
    try {
      console.log(`${branch.name}: ${await publishBranch(branch, { gitlab, opensearch, project })}`);
    } catch (err) {
      failed = true;
      console.error(`${branch.name}: ${err.message}`);
    }
  }
  if (failed) process.exitCode = 1;
}

if (require.main === module) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { buildDefinitions, ensureSnapshotIndex, gitLabClient, publishBranch };
