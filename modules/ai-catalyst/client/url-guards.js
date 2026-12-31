const SHOWCASE_ORIGIN = 'https://showcase.redhataicatalyst.com'

// The producer admits looser slugs; only this safe subset earns a link.
const SLUG_RE = /^[A-Za-z0-9_-]+$/

/** Feed-sourced links and media render only over http(s), never with URL
 *  userinfo, which can disguise a host as a trusted one. */
export function safeHttpUrl(value) {
  const raw = String(value ?? '').trim()
  if (!/^https?:\/\//i.test(raw)) return null
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
    if (parsed.username || parsed.password) return null
    return parsed.href
  } catch {
    return null
  }
}

/** Showcase project permalink; null unless the slug is a single safe ASCII
 *  segment, case preserved. */
export function showcasePermalink(slug) {
  return typeof slug === 'string' && SLUG_RE.test(slug) ? `${SHOWCASE_ORIGIN}/p/${slug}` : null
}

/** Locale date for a publishedAt timestamp; '' for missing or invalid values. */
export function formatPublishedDate(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('default', { year: 'numeric', month: 'short', day: 'numeric' })
}

/** Iframe embed URL for recognized video providers; null for anything else. */
export function videoEmbedUrl(value) {
  const url = safeHttpUrl(value)
  if (!url) return null
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase()
    if (host === 'youtube.com' || host === 'www.youtube.com' || host === 'm.youtube.com') {
      if (parsed.pathname !== '/watch') return null
      const id = parsed.searchParams.get('v')
      return /^[a-zA-Z0-9_-]+$/.test(id || '') ? `https://www.youtube.com/embed/${id}` : null
    }
    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0]
      return /^[a-zA-Z0-9_-]+$/.test(id || '') ? `https://www.youtube.com/embed/${id}` : null
    }
    if (host === 'drive.google.com' || host === 'www.drive.google.com') {
      const match = parsed.pathname.match(/^\/file\/d\/([a-zA-Z0-9_-]+)/)
      return match ? `https://drive.google.com/file/d/${match[1]}/preview` : null
    }
  } catch {
    return null
  }
  return null
}
