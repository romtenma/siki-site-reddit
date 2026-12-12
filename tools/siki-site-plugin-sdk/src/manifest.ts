import { SiteLogin, SitePluginManifest } from './types'

export const ID_RE = /^[a-z0-9][a-z0-9_-]{1,39}$/
export const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/
export const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

export type ManifestResult = { manifest?: SitePluginManifest, errors: string[] }

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0

/** At most this many sign-in pages. */
export const MAX_LOGINS = 4
const COOKIE_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,128}$/

const onDomain = (host: string, domains: string[]) => domains.some(d => host === d || host.endsWith(`.${d}`))

function validateLogin(login: unknown, domains: string[], errors: string[]): SiteLogin[] | undefined {
  if (login === undefined) return undefined
  if (!Array.isArray(login) || login.length === 0 || login.length > MAX_LOGINS) {
    errors.push(`siki.login must list 1 to ${MAX_LOGINS} sign-in pages`)
    return undefined
  }
  const result: SiteLogin[] = []
  login.forEach((l: Record<string, any>, i) => {
    const at = `siki.login[${i}]`
    if (!l || typeof l !== 'object') return void errors.push(`${at} must be an object`)
    if (!isText(l.label) || l.label.length > 40) errors.push(`${at}.label must be 1 to 40 characters`)
    let url: URL | undefined
    try { url = new URL(l.url) } catch { /* reported below */ }
    if (!url || url.protocol !== 'https:' || !onDomain(url.hostname, domains)) errors.push(`${at}.url must be an https URL on one of siki.domains`)
    if (l.cookie !== undefined && !(typeof l.cookie === 'string' && COOKIE_NAME_RE.test(l.cookie))) errors.push(`${at}.cookie must be a cookie name`)
    if (l.cookieValue !== undefined) {
      if (l.cookie === undefined) errors.push(`${at}.cookieValue needs cookie`)
      let valid = typeof l.cookieValue === 'string' && l.cookieValue.length > 0 && l.cookieValue.length <= 200
      if (valid) try { new RegExp(l.cookieValue) } catch { valid = false }
      if (!valid) errors.push(`${at}.cookieValue must be a regular expression of at most 200 characters`)
    }
    const entry: SiteLogin = { label: String(l.label ?? '').trim(), url: String(l.url ?? '') }
    if (l.cookie !== undefined) entry.cookie = l.cookie
    if (l.cookieValue !== undefined) entry.cookieValue = l.cookieValue
    result.push(entry)
  })
  return result
}

/**
 * Validates a plugin's package.json. `reservedIds` lists ids the host already uses,
 * such as built-in interpreter keys.
 */
export function validateManifest(pkg: unknown, reservedIds: Iterable<string> = []): ManifestResult {
  const errors: string[] = []
  const p = pkg as Record<string, any>
  const s = p?.siki as Record<string, any>
  if (!p || typeof p !== 'object') return { errors: ['package.json is not an object'] }
  if (!s || typeof s !== 'object') return { errors: ['"siki" field is missing'] }
  if (s.type !== 'site') errors.push('siki.type must be "site"')

  const reserved = new Set(reservedIds)
  if (!isText(s.id) || !ID_RE.test(s.id)) errors.push('siki.id must match ^[a-z0-9][a-z0-9_-]{1,39}$')
  else if (s.id.startsWith('siki') || reserved.has(s.id)) errors.push(`siki.id "${s.id}" is reserved`)

  if (!Number.isInteger(s.apiVersion) || s.apiVersion < 1) errors.push('siki.apiVersion must be a positive integer')
  if (!isText(s.title)) errors.push('siki.title is required')
  if (s.description !== undefined && typeof s.description !== 'string') errors.push('siki.description must be a string')
  for (const k of ['homepage', 'repository']) {
    if (s[k] !== undefined && !(isText(s[k]) && /^https?:\/\//.test(s[k]))) errors.push(`siki.${k} must be an http(s) URL`)
  }

  if (!Array.isArray(s.domains) || s.domains.length === 0) errors.push('siki.domains must list at least one domain')
  else for (const d of s.domains) {
    if (typeof d !== 'string' || !DOMAIN_RE.test(d)) errors.push(`siki.domains has an invalid domain: ${JSON.stringify(d)}`)
  }
  if (Array.isArray(s.domains) && new Set(s.domains).size !== s.domains.length) errors.push('siki.domains has duplicates')
  const login = validateLogin(s.login, Array.isArray(s.domains) ? s.domains.filter((d: unknown) => typeof d === 'string') : [], errors)

  if (!isText(p.version) || !SEMVER_RE.test(p.version)) errors.push('version must be semver')
  const main = p.main ?? 'index.js'
  if (!isText(main) || /^(?:[\\/]|[A-Za-z]:)/.test(main) || main.split(/[\\/]/).includes('..')) {
    errors.push('main must be a relative path inside the plugin folder')
  }

  if (errors.length) return { errors }
  const manifest: SitePluginManifest = {
    id: s.id, apiVersion: s.apiVersion, title: s.title.trim(), description: s.description,
    domains: [...s.domains], homepage: s.homepage, repository: s.repository,
    version: p.version, main,
  }
  if (login) manifest.login = login
  return { errors, manifest }
}

export type ApiCompatibility = 'ok' | 'host_too_old' | 'plugin_too_old'

export function checkApiVersion(apiVersion: number, min: number, max: number): ApiCompatibility {
  if (apiVersion > max) return 'host_too_old'
  if (apiVersion < min) return 'plugin_too_old'
  return 'ok'
}
