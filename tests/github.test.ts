import { describe, expect, it } from 'vitest'
import { BRANCH, blobSha, cleanRepo, GitHubPages, MARKER, siteUrl } from '../src/main/github'
import { FakeGitHub } from './fakeGitHub'

const file = (path: string, text: string) => ({ path, bytes: new TextEncoder().encode(text) })
const SITE = 'site-one'

describe('the GitHub repository a site goes to', () => {
  it('is owner/name, also when pasted as an address', () => {
    expect(cleanRepo('me/team-boards')).toBe('me/team-boards')
    expect(cleanRepo(' https://github.com/me/team-boards.git ')).toBe('me/team-boards')
    expect(cleanRepo('https://github.com/me/team-boards/')).toBe('me/team-boards')
    for (const bad of ['team-boards', 'me/', '/x', 'me/x/y', 'me/..', '-me/x', 'me/x y', 'https://evil.example/me/x', 42]) expect(cleanRepo(bad), String(bad)).toBeUndefined()
  })

  it('is served at the owner’s github.io address', () => {
    expect(siteUrl('Me/team-boards')).toBe('https://me.github.io/team-boards/')
    expect(siteUrl('me/me.github.io')).toBe('https://me.github.io/')
  })

  it('gives a file the same id git does', () => {
    // git hash-object of "hello\n"
    expect(blobSha(new TextEncoder().encode('hello\n'))).toBe('ce013625030ba8dba906f756967f9e9ca394464a')
  })
})

describe('publishing to gh-pages', () => {
  it('makes the branch with one commit of exactly the files given, plus the marker', async () => {
    const gh = new FakeGitHub()
    const pages = new GitHubPages(gh.token, gh.fetch)
    const result = await pages.publish(gh.repo, SITE, [file('index.html', '<p>page</p>'), file('keys.json', '{}')])
    expect(result).toMatchObject({ ok: true, url: 'https://me.github.io/team-boards/', uploaded: 3, files: 3 })
    expect(gh.files()).toEqual({ 'index.html': '<p>page</p>', 'keys.json': '{}', [MARKER]: JSON.stringify({ siteId: SITE }) })
    expect(gh.commits.get(gh.branch!)).toMatchObject({ parents: [], message: 'Publish boards' })
    expect(gh.requests.find((r) => r.method === 'POST' && r.path.endsWith('/git/refs'))!.body).toContain(`refs/heads/${BRANCH}`)
    // Only api.github.com, only this repository.
    expect(gh.requests.every((r) => r.path.startsWith(`/repos/${gh.repo}`))).toBe(true)
  })

  it('replaces the branch with a new root commit, sending only what changed', async () => {
    const gh = new FakeGitHub()
    const pages = new GitHubPages(gh.token, gh.fetch)
    await pages.publish(gh.repo, SITE, [file('index.html', 'page'), file('boards/a.json', 'one'), file('map.jpg', 'big')])
    const before = gh.requests.length
    const result = await pages.publish(gh.repo, SITE, [file('index.html', 'page'), file('boards/b.json', 'two'), file('map.jpg', 'big')])
    expect(result).toMatchObject({ ok: true, uploaded: 1, files: 4 })
    expect(Object.keys(gh.files()).sort()).toEqual([MARKER, 'boards/b.json', 'index.html', 'map.jpg'].sort())
    expect(gh.commits.get(gh.branch!)!.parents).toEqual([])
    expect(gh.requests.slice(before).find((r) => r.method === 'PATCH')!.body).toContain('"force":true')
  })

  it('does not write over a gh-pages branch it did not make unless told to', async () => {
    const gh = new FakeGitHub()
    gh.seedForeign()
    const pages = new GitHubPages(gh.token, gh.fetch)
    expect(await pages.check(gh.repo, SITE)).toEqual({ ok: true, url: 'https://me.github.io/team-boards/', hasBranch: true, ours: false })
    const refused = await pages.publish(gh.repo, SITE, [file('index.html', 'page')])
    expect(refused).toEqual({ ok: false, overwrite: true, message: expect.stringContaining('did not publish') })
    expect(gh.files()).toEqual({ 'index.html': '<h1>my blog</h1>' })
    expect(gh.requests.some((r) => r.method !== 'GET')).toBe(false)
    expect(await pages.publish(gh.repo, SITE, [file('index.html', 'page')], true)).toMatchObject({ ok: true })
    // Nor another campaign's site.
    expect(await pages.publish(gh.repo, 'site-two', [file('index.html', 'page')])).toEqual({ ok: false, overwrite: true, message: expect.stringContaining('another campaign') })
    expect(await pages.check(gh.repo, SITE)).toMatchObject({ ok: true, hasBranch: true, ours: true })
  })

  it('says in plain words what went wrong, and never repeats the token', async () => {
    const gh = new FakeGitHub()
    const messages: string[] = []
    const wrong = new GitHubPages('github_pat_WRONG000000000000000000', gh.fetch)
    const r1 = await wrong.publish(gh.repo, SITE, [file('a', 'a')])
    expect(r1).toMatchObject({ ok: false, message: expect.stringContaining('did not accept the token') })
    const pages = new GitHubPages(gh.token, gh.fetch)
    const r2 = await pages.check('me/other', SITE)
    expect(r2).toMatchObject({ ok: false, message: expect.stringContaining('found no repository me/other') })
    gh.status = { push: false }
    const r3 = await pages.check(gh.repo, SITE)
    expect(r3).toMatchObject({ ok: false, message: expect.stringContaining('not write') })
    gh.status = { empty: true }
    const r4 = await pages.publish(gh.repo, SITE, [file('a', 'a')])
    expect(r4).toMatchObject({ ok: false, message: expect.stringContaining('is empty') })
    const offline = new GitHubPages(gh.token, async () => {
      throw new Error('getaddrinfo ENOTFOUND api.github.com')
    })
    const r5 = await offline.check(gh.repo, SITE)
    expect(r5).toMatchObject({ ok: false, message: expect.stringContaining('Could not reach GitHub') })
    for (const r of [r1, r2, r3, r4, r5]) messages.push(JSON.stringify(r))
    for (const m of messages) expect(m).not.toContain(gh.token)
  })
})
