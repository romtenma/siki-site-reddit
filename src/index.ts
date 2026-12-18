// Siki site plugin for Reddit (reddit.com).
//
// Reddit serves its JSON (the same data as its pages, with .json) only to signed-in
// readers. The manifest declares Reddit's sign-in page: the user signs in from the
// thread's login menu, and Siki sends the signed-in cookies with ctx.fetch, as it did for
// the built-in interpreter. Posting and voting are not supported.
//
//   https://www.reddit.com/r/<sub>/[hot|new|…]                     → board <sub>
//   https://www.reddit.com/r/<sub>/comments/<id>/[<slug>/]           → thread
//   …/comments/<id>/<slug>/<comment>/, …/comments/<id>/comment/<comment>/ → the comment
//
// Any reddit.com host (old., new., np.) is read as www.reddit.com. Comments have ids but
// no numbers: posts are numbered with numberPosts in the order they were written, so a
// number never moves once stored; the id is kept as the postId.

// Only types and the numbering helper come from the SDK, so the bundle holds this file's
// code and that one small module.
import { numberPosts } from '@romtenma/siki-site-plugin-sdk/numbering'
import type { BoardInfo, BoardRef, Post, SiteContext, SitePlugin, SiteRef, ThreadFetchOptions, ThreadPage, ThreadRef, ThreadRow } from '@romtenma/siki-site-plugin-sdk'

const HOST = 'www.reddit.com'
const ORIGIN = `https://${HOST}`
/** Posts in a subreddit list (Reddit's largest page). */
const LIST_LIMIT = 100
/** Comments in the first request (Reddit's largest). */
const COMMENT_LIMIT = 500
/** Comments Reddit leaves out ("load more comments") that are fetched, 100 a request. */
export const MAX_MORE = 500
const MORE_BATCH = 100

const SUB_RE = /^[A-Za-z0-9_]{2,32}$/
const ID_RE = /^[a-z0-9]{1,16}$/

type Thing<T> = { kind: string, data: T }
type Listing<T> = { kind: 'Listing', data: { children: Thing<T>[], after?: string | null } }
type Media = { reddit_video?: { fallback_url?: string } } | null
type MediaItem = { status?: string, e?: string, s?: { u?: string, gif?: string, mp4?: string } }
export type Link = {
  id: string
  title?: string
  author?: string
  created_utc?: number
  num_comments?: number
  thumbnail?: string
  url?: string
  is_self?: boolean
  is_video?: boolean
  selftext_html?: string | null
  selftext?: string
  media?: Media
  secure_media?: Media
  media_metadata?: Record<string, MediaItem>
  gallery_data?: { items?: { media_id: string }[] }
  archived?: boolean
  locked?: boolean
  distinguished?: string | null
}
export type Comment = {
  id: string
  author?: string
  body?: string
  body_html?: string
  created_utc?: number
  parent_id?: string
  replies?: Listing<Comment> | ''
  distinguished?: string | null
  /** On a "more" thing: ids of the comments left out. */
  children?: string[]
  count?: number
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/** Decodes character references. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, ref: string) => {
    if (ref[0] !== '#') return NAMED[ref.toLowerCase()] ?? all
    const code = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all
  })
}

/**
 * The address an image should be shown from. preview.redd.it answers browsers with a
 * page rather than the image, so it is opened through Reddit's media viewer, as the
 * built-in interpreter did.
 */
export function mediaUrl(url: string): string {
  return /^https:\/\/preview\.redd\.it\//.test(url) ? `${ORIGIN}/media?url=${encodeURIComponent(url)}` : url
}

const absolute = (href: string) => (href.startsWith('/') ? ORIGIN + href : href)
const BREAK = '\u0000'

/**
 * Turns Reddit's HTML (body_html, selftext_html) into Siki body HTML: paragraphs and lines
 * become <br>, quotes become `> ` lines, links become their address, other markup is
 * dropped, keeping the text.
 */
export function htmlToBody(html: string | null | undefined): string {
  let s = html ?? ''
  s = s.replace(/<pre>\s*<code>([\s\S]*?)<\/code>\s*<\/pre>/g, (_, code: string) => code.replace(/\r?\n$/, '').replace(/\r?\n/g, BREAK) + BREAK)
  s = s.replace(/[\r\n\t]+/g, ' ')
  s = s.replace(/<br\s*\/?>/gi, BREAK).replace(/<hr\s*\/?>/gi, `${BREAK}----${BREAK}`)
  s = s.replace(/<\/p>/g, BREAK + BREAK).replace(/<li[^>]*>/g, `${BREAK}・`).replace(/<\/(?:ul|ol|h\d|tr|table)>/g, BREAK).replace(/<h\d[^>]*>/g, BREAK)
  s = s.replace(/<span class="md-spoiler-text"[^>]*>([\s\S]*?)<\/span>/g, '||$1||')
  s = s.replace(/<img [^>]*?src="([^"]*)"[^>]*>/g, (_, src: string) => `${BREAK}${escapeHtml(mediaUrl(decodeEntities(src)))}${BREAK}`)
  s = s.replace(/<a [^>]*?href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g, (_, href: string, text: string) => {
    const url = absolute(decodeEntities(href))
    const label = decodeEntities(text.replace(/<[^>]*>/g, '')).trim()
    const shown = escapeHtml(mediaUrl(url))
    return !label || label === url || url.endsWith(label) ? shown : `${escapeHtml(label)} ${shown}`
  })
  // Innermost quotes first, so a quote inside a quote gets both marks.
  const innermost = /<blockquote[^>]*>((?:(?!<blockquote)[\s\S])*?)<\/blockquote>/
  for (let guard = 0; guard < 100 && innermost.test(s); guard++) {
    s = s.replace(innermost, (_, inner: string) => inner.split(BREAK).map(l => l.trim()).filter(l => l).map(l => `&gt; ${l}`).join(BREAK) + BREAK + BREAK)
  }
  s = s.replace(/<[^>]*>/g, '')
  const lines = s.split(BREAK).map(l => l.replace(/ {2,}/g, ' ').trim())
  return lines.join('<br>').replace(/(?:<br>){3,}/g, '<br><br>').replace(/^(?:<br>)+|(?:<br>)+$/g, '')
}

/** The opening post's body: the link, the media and the text. */
export function linkBody(link: Link): string {
  const parts: string[] = []
  const video = (link.secure_media ?? link.media)?.reddit_video?.fallback_url
  if (video) parts.push(escapeHtml(video))
  else if (link.media_metadata) {
    const ids = link.gallery_data?.items?.map(i => i.media_id) ?? Object.keys(link.media_metadata)
    for (const id of ids) {
      const item = link.media_metadata[id]
      const url = item?.s?.u ?? item?.s?.gif ?? item?.s?.mp4
      if (url) parts.push(escapeHtml(mediaUrl(decodeEntities(url))))
    }
  } else if (!link.is_self && link.url) parts.push(escapeHtml(mediaUrl(absolute(link.url))))
  const text = link.selftext_html ? htmlToBody(link.selftext_html) : escapeHtml(link.selftext ?? '').replace(/\r?\n/g, '<br>')
  if (text) parts.push(text)
  return parts.join('<br>')
}

const isGone = (c: Comment) => c.body === '[deleted]' || c.body === '[removed]'

/** Comments in the tree, and the ids of comments Reddit left out. */
export function collect(listing: Listing<Comment> | '' | undefined, comments: Comment[] = [], more: string[] = []) {
  if (!listing || !Array.isArray(listing.data?.children)) return { comments, more }
  for (const child of listing.data.children) {
    if (child.kind === 't1') {
      comments.push(child.data)
      collect(child.data.replies, comments, more)
    } else if (child.kind === 'more') {
      more.push(...(child.data.children ?? []).filter(id => ID_RE.test(id)))
    }
  }
  return { comments, more }
}

const order = (a: { created_utc?: number, id: string }, b: { created_utc?: number, id: string }) =>
  (a.created_utc ?? 0) - (b.created_utc ?? 0) || parseInt(a.id, 36) - parseInt(b.id, 36)

/** The thread page for a post and its comments, numbered after the stored posts. */
export function toThreadPage(link: Link, all: Comment[], knownPostIds?: (string | undefined)[]): ThreadPage {
  const seen = new Set<string>([link.id])
  const comments = all.filter(c => ID_RE.test(c.id) && !seen.has(c.id) && seen.add(c.id)).sort(order)
  const numbers = numberPosts([link.id, ...comments.map(c => c.id)], knownPostIds)
  const known = new Map<string, number>()
  knownPostIds?.forEach((id, i) => { if (id !== undefined && !known.has(id)) known.set(id, i + 1) })
  // A parent no longer in the tree keeps the number it was stored under.
  const numberOf = (id: string) => numbers.get(id) ?? known.get(id)

  const post = (num: number, postId: string, author: string | undefined, created: number | undefined, body: string): Post => {
    const p: Post = { num, name: escapeHtml(author || '[deleted]'), body, postId }
    if (author && author !== '[deleted]') p.id = author
    if (created) p.postedAt = created * 1000
    return p
  }
  const posts: Post[] = [post(numbers.get(link.id)!, link.id, link.author, link.created_utc, linkBody(link))]
  for (const c of comments) {
    let body = c.body_html ? htmlToBody(c.body_html) : escapeHtml(c.body ?? '').replace(/\r?\n/g, '<br>')
    // A reply names its parent comment the way Siki links a reply.
    const parent = /^t1_([a-z0-9]+)$/.exec(c.parent_id ?? '')?.[1]
    const n = parent ? numberOf(parent) : undefined
    if (n !== undefined) body = `&gt;&gt;${n}<br>${body}`
    const p = post(numbers.get(c.id)!, c.id, c.author, c.created_utc, body)
    if (isGone(c)) p.deleted = true
    posts.push(p)
  }
  const page: ThreadPage = { title: (link.title ?? '').trim() || link.id, posts }
  if (link.archived || link.locked) page.archived = true
  return page
}

export function toRows(listing: Listing<Link>): ThreadRow[] {
  return (listing?.data?.children ?? []).filter(c => c.kind === 't3' && ID_RE.test(c.data?.id ?? '')).map(({ data: l }) => {
    const row: ThreadRow = { threadkey: l.id, title: (l.title ?? '').trim() || l.id, resCount: (l.num_comments ?? 0) + 1 }
    if (l.created_utc) row.createdAt = l.created_utc * 1000
    if (l.author) row.author = l.author
    if (l.thumbnail && /^https?:\/\//.test(l.thumbnail)) row.thumbnail = l.thumbnail
    return row
  })
}

async function getJson<T>(ctx: SiteContext, url: string): Promise<T> {
  const res = await ctx.fetch(url, { headers: { accept: 'application/json' } })
  if (res.status === 404) throw ctx.errors.notFound(`${url} was not found`)
  if (res.status === 401 || res.status === 403) {
    throw new Error(`Reddit に拒否されました（HTTP ${res.status}）。Reddit にログインしていなければ、スレッドのログインのメニューからログインしてください: ${url}`)
  }
  if (res.status !== 200) throw new Error(`HTTP ${res.status} for ${url}`)
  try {
    return JSON.parse(res.text) as T
  } catch {
    throw new Error(`Reddit が JSON を返しませんでした。Reddit にログインしていなければ、スレッドのログインのメニューからログインしてください: ${url}`)
  }
}

/** Fetches comments Reddit left out of the tree; a failure keeps what was read. */
async function fetchMore(ctx: SiteContext, linkId: string, ids: string[]): Promise<Comment[]> {
  const result: Comment[] = []
  for (let i = 0; i < Math.min(ids.length, MAX_MORE); i += MORE_BATCH) {
    const batch = ids.slice(i, Math.min(i + MORE_BATCH, MAX_MORE))
    const url = `${ORIGIN}/api/morechildren.json?api_type=json&raw_json=1&link_id=t3_${linkId}&children=${batch.join(',')}`
    try {
      const data = await getJson<{ json?: { data?: { things?: Thing<Comment>[] } } }>(ctx, url)
      for (const t of data.json?.data?.things ?? []) if (t.kind === 't1') result.push(t.data)
    } catch (e) {
      ctx.log.warn('could not read more comments', e)
      break
    }
  }
  return result
}

const plugin: SitePlugin = {
  resolveUrl(url: URL): SiteRef | null {
    const parts = url.pathname.split('/').filter(p => p)
    if (parts[0] !== 'r' || !SUB_RE.test(parts[1] ?? '')) return null
    const board = parts[1]
    if (parts[2] !== 'comments') return { type: 'board', host: HOST, board }
    const threadkey = parts[3]?.toLowerCase()
    if (!threadkey || !ID_RE.test(threadkey)) return null
    const ref: ThreadRef = { type: 'thread', host: HOST, board, threadkey }
    // …/<slug>/<comment>/ and …/comment/<comment>/ both name the comment sixth.
    const comment = parts[5]?.toLowerCase()
    return comment && ID_RE.test(comment) && comment !== threadkey ? { ...ref, postId: comment } : ref
  },

  buildUrl(ref: SiteRef): string {
    if (ref.type === 'board') return `${ORIGIN}/r/${ref.board}/`
    const url = `${ORIGIN}/r/${ref.board}/comments/${ref.threadkey}/`
    return ref.postId && ref.postId !== ref.threadkey ? `${url}comment/${ref.postId}/` : url
  },

  async getBoardInfo(ref: BoardRef): Promise<BoardInfo> {
    return { title: `r/${ref.board}`, noname: '[deleted]' }
  },

  async getThreadList(ref: BoardRef, ctx: SiteContext): Promise<ThreadRow[]> {
    const listing = await getJson<Listing<Link>>(ctx, `${ORIGIN}/r/${ref.board}.json?limit=${LIST_LIMIT}&raw_json=1`)
    return toRows(listing)
  },

  async getThread(ref: ThreadRef, opts: ThreadFetchOptions, ctx: SiteContext): Promise<ThreadPage> {
    const data = await getJson<[Listing<Link>, Listing<Comment>]>(ctx, `${ORIGIN}/r/${ref.board}/comments/${ref.threadkey}.json?limit=${COMMENT_LIMIT}&raw_json=1`)
    const link = Array.isArray(data) ? data[0]?.data?.children?.find(c => c.kind === 't3')?.data : undefined
    if (!link) throw ctx.errors.notFound(`post ${ref.threadkey} was not found`)
    const { comments, more } = collect(data[1])
    if (more.length) comments.push(...await fetchMore(ctx, link.id, more))
    const page = toThreadPage(link, comments, opts.knownPostIds)
    // Reddit has no conditional requests: report no change when every post is already
    // stored under its id. A log stored without ids is always replaced.
    const stored = new Set(opts.knownPostIds ?? [])
    if (!opts.retry && opts.knownCount > 0 && page.posts.every(p => stored.has(p.postId))) throw ctx.errors.unchanged()
    return page
  },
}

export default plugin
