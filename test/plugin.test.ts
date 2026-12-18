import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { createTestContext, readManifest, runResolveUrl, runThread, runThreadList } from '@romtenma/siki-site-plugin-sdk/testing'
import plugin, { htmlToBody, mediaUrl } from '../src/index'

// The fixtures are small hand-written files in the shape of Reddit's JSON (the pages'
// .json, with raw_json=1, and /api/morechildren).
const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf8')
const { manifest } = readManifest(join(__dirname, '..'))
const domains = manifest?.domains ?? []

const ORIGIN = 'https://www.reddit.com'
const board = { type: 'board', host: 'www.reddit.com', board: 'programming' } as const
const thread = { type: 'thread', host: 'www.reddit.com', board: 'programming', threadkey: '1pk3c9z' } as const
const LIST = `${ORIGIN}/r/programming.json?limit=100&raw_json=1`
const THREAD = `${ORIGIN}/r/programming/comments/1pk3c9z.json?limit=500&raw_json=1`
const MORE = `${ORIGIN}/api/morechildren.json?api_type=json&raw_json=1&link_id=t3_1pk3c9z&children=k1e,k1f`
const routes = { [THREAD]: fixture('thread.json'), [MORE]: fixture('more.json') }
const IDS = ['1pk3c9z', 'k1a', 'k1b', 'k1c', 'k1e', 'k1f']

test('package.json is a valid manifest with Reddit\'s sign-in page', () => {
  assert.deepEqual(readManifest(join(__dirname, '..')).errors, [])
  assert.deepEqual(domains, ['reddit.com'])
  assert.deepEqual(manifest?.login, [{ label: 'Reddit', url: 'https://www.reddit.com/login/', cookie: 'reddit_session', cookieValue: '^.{10,}$' }])
})

test('subreddit and post URLs on any reddit.com host resolve without a request', async () => {
  const c = createTestContext()
  const resolve = async (url: string) => {
    const { ref, error } = await runResolveUrl(plugin, url, c, domains)
    assert.equal(error, undefined, url)
    return ref
  }
  for (const url of ['https://www.reddit.com/r/programming/', 'https://old.reddit.com/r/programming/new/', 'https://reddit.com/r/programming']) {
    assert.deepEqual(await resolve(url), board, url)
  }
  assert.deepEqual(await resolve('https://www.reddit.com/r/programming/comments/1pk3c9z/show_rprogramming_a_tiny_parser/'), thread)
  assert.deepEqual(await resolve('https://new.reddit.com/r/programming/comments/1PK3C9Z'), thread)
  assert.deepEqual(await resolve('https://www.reddit.com/r/programming/comments/1pk3c9z/show/k1c/?context=3'), { ...thread, postId: 'k1c' })
  assert.deepEqual(await resolve('https://www.reddit.com/r/programming/comments/1pk3c9z/comment/k1c/'), { ...thread, postId: 'k1c' })
  for (const url of ['https://www.reddit.com/', 'https://www.reddit.com/user/someone_1/', 'https://www.reddit.com/r/x/', 'https://www.reddit.com/r/programming/comments/bad-id/']) {
    assert.equal(await resolve(url), null, url)
  }
  assert.equal(c.requests.length, 0)
})

test('buildUrl gives subreddit, post and comment pages', () => {
  assert.equal(plugin.buildUrl(board), 'https://www.reddit.com/r/programming/')
  assert.equal(plugin.buildUrl(thread), 'https://www.reddit.com/r/programming/comments/1pk3c9z/')
  assert.equal(plugin.buildUrl({ ...thread, postId: 'k1c' }), 'https://www.reddit.com/r/programming/comments/1pk3c9z/comment/k1c/')
})

test('the subreddit listing becomes the thread list', async () => {
  const c = createTestContext({ routes: { [LIST]: fixture('list.json') } })
  const { rows, warnings } = await runThreadList(plugin, board, c)
  assert.deepEqual(warnings, [])
  assert.deepEqual(rows, [
    { threadkey: '1pk2x0a', title: 'Weekly thread & questions', resCount: 13, createdAt: 1797033600000, author: 'AutoModerator' },
    { threadkey: '1pk3c9z', title: 'Show r/programming: a tiny <parser>', resCount: 1, createdAt: 1797040800000, author: 'someone_1', thumbnail: 'https://b.thumbs.redditmedia.com/abc.jpg' },
  ])
  assert.equal(c.requests[0].init.headers?.accept, 'application/json')
  assert.deepEqual(await plugin.getBoardInfo!(board, c), { title: 'r/programming', noname: '[deleted]' })
})

test('a post and its comments, with the ones Reddit left out, become numbered posts', async () => {
  const c = createTestContext({ routes })
  const { page, text, warnings } = await runThread(plugin, thread, c)
  assert.deepEqual(warnings, [])
  assert.deepEqual(c.requests.map(r => r.url), [THREAD, MORE], 'a "continue this thread" link with no ids is not fetched')
  assert.equal(page.title, 'Show r/programming: a tiny <parser>')
  assert.deepEqual(page.posts.map(p => [p.num, p.postId, p.name]), [
    [1, '1pk3c9z', 'someone_1'], [2, 'k1a', 'alice'], [3, 'k1b', '[deleted]'], [4, 'k1c', 'someone_1'], [5, 'k1e', 'bob'], [6, 'k1f', 'carol'],
  ])
  const [op, a, removed, c1, e, f] = page.posts
  assert.equal(op.body, 'https://example.com/parser<br>Source &amp; docs are on GitHub https://github.com/x/parser.')
  assert.equal(op.id, 'someone_1')
  assert.equal(op.postedAt, 1797040800000)
  assert.equal(a.body, 'Nice work.<br><br>&gt; a tiny &lt;parser&gt;<br><br>Does it handle unicode?')
  assert.equal(removed.deleted, true)
  assert.equal(removed.id, undefined)
  assert.equal(c1.body, '&gt;&gt;2<br>Yes, see the FAQ https://www.reddit.com/r/programming/wiki/faq and ||tests||.<br><br>parse(&quot;é&quot;)<br>=&gt; ok')
  assert.equal(e.body, `&gt;&gt;2<br>${mediaUrl('https://preview.redd.it/x.png?width=640&auto=webp&s=abc').replace(/&/g, '&amp;')}`)
  assert.equal(f.body, '&gt;&gt;4<br>+1')
  assert.equal(page.archived, undefined)
  assert.match(text.split('\n')[1], /<>k1a$/, 'the comment id is the last column')
})

test('stored numbers stay; nothing new is unchanged; retry and a log without ids read again', async () => {
  // k1b was stored at 3 and k1e is new; the stored numbers do not move.
  const known = ['1pk3c9z', 'k1a', 'k1c', 'k1b', 'k1f']
  const { page } = await runThread(plugin, thread, createTestContext({ routes }), { knownCount: 5, knownPostIds: known })
  assert.deepEqual(page.posts.map(p => [p.postId, p.num]), [['1pk3c9z', 1], ['k1a', 2], ['k1b', 4], ['k1c', 3], ['k1e', 6], ['k1f', 5]])
  assert.equal(page.posts.find(p => p.postId === 'k1f')!.body, '&gt;&gt;3<br>+1')

  await assert.rejects(runThread(plugin, thread, createTestContext({ routes }), { knownCount: 6, knownPostIds: IDS }), (e: Error & { code?: string }) => e.code === 'unchanged')
  const retry = await runThread(plugin, thread, createTestContext({ routes }), { knownCount: 6, knownPostIds: IDS, retry: true })
  assert.equal(retry.page.posts.length, 6)
  const legacy = await runThread(plugin, thread, createTestContext({ routes }), { knownCount: 3, knownPostIds: [undefined, undefined, undefined] })
  assert.deepEqual(legacy.page.posts.map(p => p.num), [1, 2, 3, 4, 5, 6])
})

test('a failed "more comments" request keeps the comments already read', async () => {
  const c = createTestContext({ routes: { [THREAD]: fixture('thread.json'), [MORE]: { status: 500 } } })
  const { page } = await runThread(plugin, thread, c)
  assert.deepEqual(page.posts.map(p => p.postId), ['1pk3c9z', 'k1a', 'k1b', 'k1c'])
  assert.equal(c.logs.filter(l => l.level === 'warn').length, 1)
})

test('a locked post is a past log; refusals ask the user to sign in; a missing post is not found', async () => {
  const locked = JSON.parse(fixture('thread.json'))
  locked[0].data.children[0].data.locked = true
  const { page } = await runThread(plugin, thread, createTestContext({ routes: { ...routes, [THREAD]: JSON.stringify(locked) } }))
  assert.equal(page.archived, true)

  await assert.rejects(runThread(plugin, thread, createTestContext({ routes: { [THREAD]: { status: 403, text: '<title>Blocked</title>' } } })), /HTTP 403.*ログイン/)
  await assert.rejects(runThreadList(plugin, board, createTestContext({ routes: { [LIST]: '<!doctype html><html>' } })), /JSON.*ログイン/)
  await assert.rejects(runThread(plugin, thread, createTestContext()), (e: Error & { code?: string }) => e.code === 'not_found')
})

test('Reddit HTML becomes Siki body HTML', () => {
  assert.equal(htmlToBody('<div class="md"><ul>\n<li>one</li>\n<li>two</li>\n</ul>\n\n<hr/>\n\n<p>end<br/>line</p></div>'), '・one<br>・two<br><br>----<br>end<br>line')
  assert.equal(htmlToBody('<blockquote><blockquote><p>a</p></blockquote><p>b</p></blockquote>'), '&gt; &gt; a<br>&gt; b')
  assert.equal(htmlToBody('<p><a href="https://example.com/a?x=1&amp;y=2">docs</a></p>'), 'docs https://example.com/a?x=1&amp;y=2')
  assert.equal(htmlToBody(null), '')
  assert.equal(mediaUrl('https://i.redd.it/abc.png'), 'https://i.redd.it/abc.png')
  assert.equal(mediaUrl('https://preview.redd.it/x.png?s=1'), 'https://www.reddit.com/media?url=https%3A%2F%2Fpreview.redd.it%2Fx.png%3Fs%3D1')
})
