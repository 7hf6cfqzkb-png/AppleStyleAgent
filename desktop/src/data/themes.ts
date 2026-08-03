import type { ThemeVariant, ThemeOption, DiscoveredTheme } from '../types'

export const THEME_OPTIONS: ThemeOption[] = [
  // ── Landscape ──────────────────────────────────
  {
    id: 'landscape-mountain',
    category: 'landscape',
    label: 'Mountain Lake',
    themeType: 'image',
    src: 'https://picsum.photos/id/29/1920/1080',
    thumbnailUrl: 'https://picsum.photos/id/29/300/200',
  },
  {
    id: 'landscape-forest',
    category: 'landscape',
    label: 'Forest Path',
    themeType: 'image',
    src: 'https://picsum.photos/id/10/1920/1080',
    thumbnailUrl: 'https://picsum.photos/id/10/300/200',
  },
  {
    id: 'landscape-ocean',
    category: 'landscape',
    label: 'Ocean Shore',
    themeType: 'image',
    src: 'https://picsum.photos/id/146/1920/1080',
    thumbnailUrl: 'https://picsum.photos/id/146/300/200',
  },
  {
    id: 'landscape-sunset',
    category: 'landscape',
    label: 'Golden Sunset',
    themeType: 'image',
    src: 'https://picsum.photos/id/116/1920/1080',
    thumbnailUrl: 'https://picsum.photos/id/116/300/200',
  },

  // ── Cyberpunk — night city / neon vibes ────────
  {
    id: 'cyberpunk-night',
    category: 'cyberpunk',
    label: 'Neon City',
    themeType: 'image',
    src: 'https://picsum.photos/id/48/1920/1080',
    thumbnailUrl: 'https://picsum.photos/id/48/300/200',
  },
  {
    id: 'cyberpunk-towers',
    category: 'cyberpunk',
    label: 'Night Towers',
    themeType: 'image',
    src: 'https://picsum.photos/id/57/1920/1080',
    thumbnailUrl: 'https://picsum.photos/id/57/300/200',
  },
  {
    id: 'cyberpunk-bridge',
    category: 'cyberpunk',
    label: 'City Bridge',
    themeType: 'image',
    src: 'https://picsum.photos/id/306/1920/1080',
    thumbnailUrl: 'https://picsum.photos/id/306/300/200',
  },
  {
    id: 'cyberpunk-avenue',
    category: 'cyberpunk',
    label: 'Night Avenue',
    themeType: 'image',
    src: 'https://picsum.photos/id/482/1920/1080',
    thumbnailUrl: 'https://picsum.photos/id/482/300/200',
  },

  // ── Hong Kong Retro — urban streets ────────────
  {
    id: 'hongkong-downtown',
    category: 'hongkong',
    label: 'Downtown',
    themeType: 'image',
    src: 'https://picsum.photos/id/43/1920/1080',
    thumbnailUrl: 'https://picsum.photos/id/43/300/200',
  },
  {
    id: 'hongkong-boulevard',
    category: 'hongkong',
    label: 'Boulevard',
    themeType: 'image',
    src: 'https://picsum.photos/id/180/1920/1080',
    thumbnailUrl: 'https://picsum.photos/id/180/300/200',
  },
  {
    id: 'hongkong-alley',
    category: 'hongkong',
    label: 'Night Alley',
    themeType: 'image',
    src: 'https://picsum.photos/id/274/1920/1080',
    thumbnailUrl: 'https://picsum.photos/id/274/300/200',
  },
  {
    id: 'hongkong-tower',
    category: 'hongkong',
    label: 'City Tower',
    themeType: 'image',
    src: 'https://picsum.photos/id/534/1920/1080',
    thumbnailUrl: 'https://picsum.photos/id/534/300/200',
  },

  // ── Video — looping ambient videos ─────────────
  // Sourced from mixkit.co (stable direct mp4 CDN, no token required).
  // Previously used coverr.co URLs but that CDN now 301-redirects all
  // direct mp4 requests to its homepage paywall, so the <video> element
  // loaded an HTML page instead of a video and could not play. 720p is
  // a deliberate choice: ~4-9 MB per clip vs 50-90 MB for 1080p, and the
  // background sits under a translucent glass scrim so the extra
  // resolution isn't visible anyway.
  {
    id: 'video-rain',
    category: 'video',
    label: 'Rain Window',
    themeType: 'video',
    src: 'https://assets.mixkit.co/videos/18312/18312-720.mp4',
    thumbnailUrl: 'https://picsum.photos/id/943/300/200',
  },
  {
    id: 'video-neon',
    category: 'video',
    label: 'Neon Nights',
    themeType: 'video',
    src: 'https://assets.mixkit.co/videos/50453/50453-720.mp4',
    thumbnailUrl: 'https://picsum.photos/id/48/300/200',
  },
  {
    id: 'video-ocean',
    category: 'video',
    label: 'Ocean Waves',
    themeType: 'video',
    src: 'https://assets.mixkit.co/videos/44392/44392-720.mp4',
    thumbnailUrl: 'https://picsum.photos/id/146/300/200',
  },
  {
    id: 'video-fog',
    category: 'video',
    label: 'Mountain Fog',
    themeType: 'video',
    src: 'https://assets.mixkit.co/videos/22728/22728-720.mp4',
    thumbnailUrl: 'https://picsum.photos/id/1015/300/200',
  },
]

export const THEME_CATEGORIES: { id: ThemeVariant; label: string }[] = [
  { id: 'landscape', label: 'Landscape' },
  { id: 'cyberpunk', label: 'Cyberpunk' },
  { id: 'hongkong',  label: 'HK Retro' },
  { id: 'video',     label: 'Video' },
  { id: 'custom',    label: 'Custom' },
]

export function getThemeSrc(themeId: string): string | undefined {
  // Check built-ins first
  const builtin = THEME_OPTIONS.find((t) => t.id === themeId)
  if (builtin) return builtin.src
  // Check discovered
  const discovered = loadDiscoveredThemes().find((t) => t.id === themeId)
  return discovered?.src
}

export function getThemeType(themeId: string): 'image' | 'video' {
  const builtin = THEME_OPTIONS.find((t) => t.id === themeId)
  return builtin?.themeType ?? 'image'
}

export function getThemeCategory(themeId: string): ThemeVariant {
  const builtin = THEME_OPTIONS.find((t) => t.id === themeId)
  if (builtin) return builtin.category
  // Check favorites / discovered
  const discovered = loadDiscoveredThemes().find((t) => t.id === themeId)
  if (discovered) return 'custom'
  // Fallback — derive from ID prefix
  if (themeId.startsWith('fav-') || themeId.startsWith('disc-')) return 'custom'
  return 'landscape'
}

export function getAllThemes(): ThemeOption[] {
  const discovered = loadDiscoveredThemes().map((d) => ({
    id: d.id,
    category: 'custom' as ThemeVariant,
    label: d.label,
    themeType: 'image' as const,
    src: d.src,
    thumbnailUrl: d.thumbnailUrl,
  }))
  return [...THEME_OPTIONS, ...discovered]
}

export function getCategoryThemes(category: ThemeVariant): ThemeOption[] {
  if (category === 'custom') {
    return loadDiscoveredThemes().map((d) => ({
      id: d.id,
      category: 'custom' as ThemeVariant,
      label: d.label,
      themeType: 'image' as const,
      src: d.src,
      thumbnailUrl: d.thumbnailUrl,
    }))
  }
  return THEME_OPTIONS.filter((t) => t.category === category)
}

// ── Discovered themes (auto-fetched from network) ──

const DISCOVERED_KEY = 'discoveredThemes'

export function loadDiscoveredThemes(): DiscoveredTheme[] {
  try {
    const raw = localStorage.getItem(DISCOVERED_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) return parsed
    }
  } catch {}
  return []
}

export function saveDiscoveredThemes(themes: DiscoveredTheme[]) {
  try {
    localStorage.setItem(DISCOVERED_KEY, JSON.stringify(themes))
  } catch {}
}

export async function fetchFromNetwork(
  count: number = 12,
  onProgress?: (msg: string) => void,
): Promise<DiscoveredTheme[]> {
  // Fetch random photos from picsum (free, no auth needed)
  // We request 2 pages of 30 to get enough variety, then pick `count` randomly
  onProgress?.('Fetching...')
  const pages = [1, 2, 3]
  const allPhotos: { id: string; author: string }[] = []

  for (const page of pages) {
    try {
      const resp = await fetch(`https://picsum.photos/v2/list?page=${page}&limit=30`)
      if (!resp.ok) continue
      const data = await resp.json()
      allPhotos.push(...data)
      if (allPhotos.length >= count * 3) break
    } catch {}
  }

  if (allPhotos.length === 0) {
    // Fallback: generate from known working IDs
    const fallbackIds = [
      '10','11','12','13','14','15','16','17','18','19','20',
      '21','22','23','24','25','26','27','28','29','30',
      '31','32','33','34','35','36','37','38','39','40',
      '41','42','43','44','45','46','47','48','49','50',
      '51','52','53','54','55','56','57','58','59','60',
    ]
    const selected = fallbackIds.sort(() => Math.random() - 0.5).slice(0, count)
    return selected.map((id) => ({
      id: `disc-${id}`,
      src: `https://picsum.photos/id/${id}/1920/1080`,
      thumbnailUrl: `https://picsum.photos/id/${id}/300/200`,
      author: 'Picsum',
      label: `Photo #${id}`,
      addedAt: Date.now(),
    }))
  }

  // Shuffle and pick
  const shuffled = allPhotos.sort(() => Math.random() - 0.5).slice(0, count)
  onProgress?.(`Found ${shuffled.length} photos`)

  return shuffled.map((p) => ({
    id: `disc-${p.id}`,
    src: `https://picsum.photos/id/${p.id}/1920/1080`,
    thumbnailUrl: `https://picsum.photos/id/${p.id}/300/200`,
    author: p.author,
    label: p.author.length > 18 ? p.author.slice(0, 16) + '...' : p.author,
    addedAt: Date.now(),
  }))
}

// ── Favorites helpers ──

export function loadFavoriteIds(): string[] {
  try {
    const raw = localStorage.getItem('favoriteIds')
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) return parsed
    }
  } catch {}
  return []
}

export function saveFavoriteIds(ids: string[]) {
  try {
    localStorage.setItem('favoriteIds', JSON.stringify(ids))
  } catch {}
}

export function isFavorite(themeId: string): boolean {
  return loadFavoriteIds().includes(themeId)
}

export function toggleFavorite(themeId: string): string[] {
  const current = loadFavoriteIds()
  const next = current.includes(themeId)
    ? current.filter((id) => id !== themeId)
    : [...current, themeId]
  saveFavoriteIds(next)
  return next
}
