export interface SkillDef {
  name: string
  description: string
  /** Which model tier this skill prefers: 'flash' (fast/simple) or 'pro' (complex) */
  tier: 'flash' | 'pro'
}

const SKILLS: SkillDef[] = [
  // ── Code ──
  { name: '/code-review', description: 'Review code for bugs, security, and style', tier: 'pro' },
  { name: '/security-review', description: 'Security-focused code audit', tier: 'pro' },
  { name: '/systematic-debugging', description: 'Step-by-step root cause analysis', tier: 'pro' },
  { name: '/simplify', description: 'Refactor for simplicity and readability', tier: 'flash' },
  { name: '/test-driven-development', description: 'Write tests first, then implement', tier: 'pro' },

  // ── Planning ──
  { name: '/brainstorming', description: 'Explore ideas before building', tier: 'pro' },
  { name: '/writing-plans', description: 'Design implementation plans', tier: 'pro' },
  { name: '/executing-plans', description: 'Execute an approved plan step by step', tier: 'pro' },

  // ── Documentation ──
  { name: '/chinese-documentation', description: 'Generate Chinese documentation', tier: 'flash' },
  { name: '/docx-to-markdown', description: 'Convert Word docs to Markdown', tier: 'flash' },
  { name: '/md-to-docx', description: 'Convert Markdown to Word docs', tier: 'flash' },

  // ── Git ──
  { name: '/chinese-git-workflow', description: 'Git workflow with Chinese conventions', tier: 'flash' },
  { name: '/chinese-commit-conventions', description: 'Commit message conventions (Chinese)', tier: 'flash' },
  { name: '/finishing-a-development-branch', description: 'Merge, clean up, and close a branch', tier: 'flash' },
  { name: '/using-git-worktrees', description: 'Work with isolated git worktrees', tier: 'flash' },

  // ── Design / UI ──
  { name: '/apple-design', description: 'Apply Apple HIG-inspired design', tier: 'flash' },
  { name: '/redesign-skill', description: 'Redesign a component or page', tier: 'pro' },
  { name: '/image-to-code-skill', description: 'Convert design mockups to code', tier: 'pro' },

  // ── Data ──
  { name: '/dataviz', description: 'Create charts, graphs, and dashboards', tier: 'pro' },

  // ── Review / Quality ──
  { name: '/requesting-code-review', description: 'Prepare code for review', tier: 'flash' },
  { name: '/receiving-code-review', description: 'Process review feedback', tier: 'flash' },
  { name: '/verification-before-completion', description: 'Verify all requirements before done', tier: 'flash' },

  // ── MCP / Config ──
  { name: '/mcp-builder', description: 'Build an MCP server', tier: 'pro' },
  { name: '/init', description: 'Initialize project configuration', tier: 'flash' },
]

// Dynamic skills fetched from backend — merged with hardcoded on load
let _dynamicSkills: SkillDef[] = []
let _fetched = false
let _listeners: Array<() => void> = []

function notify() {
  _listeners.forEach((cb) => cb())
}

export function subscribeToSkills(cb: () => void) {
  _listeners.push(cb)
  return () => { _listeners = _listeners.filter((l) => l !== cb) }
}

export function getSkillsSnapshot(): SkillDef[] {
  return _dynamicSkills.length > 0 ? _dynamicSkills : SKILLS
}

function mergeSkills(backendSkills: { name: string; description: string }[]): SkillDef[] {
  const existing = new Set(SKILLS.map((s) => s.name))
  const merged = [...SKILLS]
  for (const s of backendSkills) {
    if (!existing.has(s.name)) {
      // Default tier to 'pro' for backend-only skills
      merged.push({ name: s.name, description: s.description || 'No description', tier: 'pro' })
    }
  }
  return merged
}

export async function fetchSkills(apiBase: string): Promise<void> {
  if (_fetched) return
  _fetched = true
  try {
    const res = await fetch(`${apiBase}/skills`)
    if (res.ok) {
      const data = await res.json()
      if (data.skills && Array.isArray(data.skills)) {
        _dynamicSkills = mergeSkills(data.skills)
        notify()
      }
    }
  } catch {
    // Fall back to hardcoded list
  }
}

export default SKILLS

export function matchSkills(query: string): SkillDef[] {
  const q = query.toLowerCase().replace(/^[/$]\s*/, '')
  const all = getSkillsSnapshot()
  if (!q) return all
  return all.filter(
    (s) =>
      s.name.toLowerCase().includes(q) ||
      s.description.toLowerCase().includes(q),
  )
}
