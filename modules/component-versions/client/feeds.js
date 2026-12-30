// Shared by the static preview, the module and the Node snapshot builder.
// Accelerator tags are navigation aids, not a compatibility matrix.
const ghUrl = repo => `https://api.github.com/repos/${repo}/releases?per_page=100`
function github(name, category, accelerators, repo) {
  return {
    name, category, accelerators, source: `https://github.com/${repo}/releases`,
    feedType: 'github', feedUrl: ghUrl(repo),
  }
}

export const feeds = [
  github('vLLM', 'Serving', ['NVIDIA', 'AMD'], 'vllm-project/vllm'),
  github('PyTorch', 'Frameworks', ['NVIDIA', 'AMD', 'Intel'], 'pytorch/pytorch'),
  {
    name: 'CUDA Toolkit', category: 'Accelerators', accelerators: ['NVIDIA'],
    source: 'https://pypi.org/project/cuda-toolkit/#history',
    feedType: 'pypi', feedUrl: 'https://pypi.org/pypi/cuda-toolkit/json',
  },
  {
    ...github('ROCm', 'Accelerators', ['AMD'], 'ROCm/TheRock'),
    legacyUrl: ghUrl('ROCm/legacy-rocm-build'),
  },
  {
    name: 'Python', category: 'Runtime', accelerators: [], browser: false,
    source: 'https://www.python.org/downloads/',
    feedType: 'python', feedUrl: 'https://www.python.org/api/v2/downloads/release/?is_published=true',
  },
  github('llm-compressor', 'Optimization', [], 'vllm-project/llm-compressor'),
  github('llm-d', 'Distributed', [], 'llm-d/llm-d'),
  github('GuideLLM', 'Benchmarking', [], 'vllm-project/guidellm'),
  github('vllm-gaudi', 'Plugins', ['Intel'], 'vllm-project/vllm-gaudi'),
  github('TPU Inference', 'Plugins', ['Google'], 'vllm-project/tpu-inference'),
  github('TensorRT-LLM', 'Serving', ['NVIDIA'], 'NVIDIA/TensorRT-LLM'),
  github('Triton', 'Compilers', ['NVIDIA', 'AMD'], 'triton-lang/triton'),
]

function release(version, timestamp, url, prerelease = false) {
  const match = /^(?:\d+\.)+\d+(?:[-.]?(alpha|a|beta|b|rc|post)[.-]?\d*)?$/i.exec(version)
  if (!match || !timestamp || !(Date.parse(timestamp) <= Date.now())) return null
  const suffix = match[1]?.toLowerCase()
  const stage = { rc: 'RC', alpha: 'Alpha', a: 'Alpha', beta: 'Beta', b: 'Beta' }[suffix]
  // GitHub can mark a numbered preview without naming its channel.
  if (!stage && prerelease) return null
  return { version, date: new Date(timestamp).toISOString(), kind: stage || 'Stable', url }
}

function githubHistory(data, component, prefix = 'v') {
  return data.map(item => {
    if (item.draft || !item.tag_name) return null
    const tag = item.tag_name
    if (prefix !== 'v' && !tag.startsWith(prefix)) return null
    const version = tag.startsWith(prefix) ? tag.slice(prefix.length) : tag
    return release(version, item.published_at,
      `${component.source}/tag/${encodeURIComponent(tag)}`, item.prerelease)
  })
}

function pypiHistory(data) {
  return Object.entries(data.releases).map(([version, files]) => {
    const firstUpload = files.filter(file => !file.yanked)
      .map(file => file.upload_time_iso_8601).sort()[0]
    return release(version, firstUpload, `https://pypi.org/project/cuda-toolkit/${version}/`)
  })
}

function pythonHistory(data) {
  return data.filter(item => item.is_published && /^python-\d+[a-z0-9]*$/.test(item.slug))
    .map(item => release(item.name.replace(/^Python /, ''), item.release_date,
      `https://www.python.org/downloads/release/${item.slug}/`, item.pre_release))
}

async function readFeed(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(15000), credentials: 'omit' })
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`)
  return response.json()
}

export async function fetchComponent(component) {
  const data = await readFeed(component.feedUrl)
  let records
  if (component.feedType === 'pypi') records = pypiHistory(data)
  else if (component.feedType === 'python') records = pythonHistory(data)
  else if (component.legacyUrl) {
    // ROCm Core SDK moved to TheRock with 7.14.0. Keep the older SDK release history.
    const legacy = await readFeed(component.legacyUrl)
    const previous = githubHistory(legacy, { source: 'https://github.com/ROCm/legacy-rocm-build/releases' }, 'rocm-')
    const transition = previous.find(r => r?.version === '7.14.0')
    records = githubHistory(data, component, 'therock-')
      .filter(r => r && (!transition || r.date > transition.date)).concat(previous)
  } else records = githubHistory(data, component)

  const releases = records.filter(Boolean).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 60)
  if (!releases.some(r => r.kind === 'Stable')) throw new Error(`No stable release for ${component.name}`)
  return { ...component, releases, updatedAt: new Date().toISOString() }
}
