export interface SkillDef {
  name: string
  description: string
  /** Which model tier this skill prefers: 'flash' (fast/simple) or 'pro' (complex) */
  tier: 'flash' | 'pro'
}

const SKILLS: SkillDef[] = []

// Dynamic skills fetched from backend — the sole source of truth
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
  return _dynamicSkills
}

function mergeSkills(backendSkills: { name: string; description: string }[]): SkillDef[] {
  return backendSkills.map((s) => ({
    name: s.name,
    description: s.description || 'No description',
    tier: 'pro' as const,
  }))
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
