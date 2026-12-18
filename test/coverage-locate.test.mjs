import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'

// scripts/mutate.mjs runs this suite against a deliberately broken copy, so the
// entry point is overridable; everything else runs the real one.
const CLI =
  process.env.SASJS_RELEASE_ENTRY || fileURLToPath(new URL('../release.mjs', import.meta.url))

const execFileAsync = promisify(execFile)

// a CI runner sets these, and the tool reads them to decide where it is: cleared so a
// case opts in rather than inherits the build's own forge
const CI_VARS = [
  'GITHUB_ACTIONS',
  'GITHUB_SERVER_URL',
  'GITHUB_REPOSITORY',
  'GITLAB_CI',
  'CI_API_V4_URL',
  'GH_TOKEN',
  'GITHUB_TOKEN'
]

const SHA = {
  base: 'a'.repeat(40),
  near: 'b'.repeat(40),
  far: 'c'.repeat(40),
  older: 'd'.repeat(40)
}

const WORKFLOW = '.github/workflows/coverage-baseline.yml'
const RUNS = '/repos/sasjs/app/actions/workflows/coverage-baseline.yml/runs'

/** A GitHub API that records what was asked, so the order and the bounds are asserted. */
async function stub(respond) {
  const seen = []

  const server = http.createServer((request, response) => {
    request.on('data', () => {})
    request.on('end', () => {
      seen.push({
        method: request.method,
        url: request.url,
        auth: request.headers.authorization,
        accept: request.headers.accept,
        apiVersion: request.headers['x-github-api-version'],
        type: request.headers['content-type']
      })

      const { status = 200, json = {} } = respond(request) || {}
      response.writeHead(status, { 'content-type': 'application/json', connection: 'close' })
      response.end(JSON.stringify(json))
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))

  return {
    seen,
    base: `http://127.0.0.1:${server.address().port}`,
    stop: () => {
      server.closeAllConnections()
      server.close()
    }
  }
}

/** The key=value lines a workflow would read back out of GITHUB_OUTPUT. */
const parse = (text) =>
  Object.fromEntries(
    text
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const at = line.indexOf('=')
        return [line.slice(0, at), line.slice(at + 1)]
      })
  )

async function locate(host, { base = SHA.base, repo = 'sasjs/app', apiUrl, argv = [], env = {} } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'locate-'))
  const out = join(cwd, 'github-output')
  writeFileSync(out, '')

  const api = apiUrl ?? host?.base
  const args = [
    CLI,
    '--coverage-locate',
    '--repo-dir',
    cwd,
    ...(api ? ['--api-url', api] : []),
    '--repo',
    repo,
    ...(base === null ? [] : ['--coverage-base-sha', base]),
    '--output',
    out,
    ...argv
  ]
  const runEnv = {
    ...process.env,
    ...Object.fromEntries(CI_VARS.map((name) => [name, ''])),
    GH_TOKEN: 'token-123',
    ...env
  }

  try {
    const { stdout, stderr } = await execFileAsync('node', args, { encoding: 'utf8', env: runEnv })
    return { code: 0, out: `${stdout}${stderr}`, keys: parse(readFileSync(out, 'utf8')), cwd }
  } catch (error) {
    return {
      code: error.code,
      out: `${error.stdout || ''}${error.stderr || ''}`,
      keys: parse(readFileSync(out, 'utf8')),
      cwd
    }
  }
}

/** The answers that make a workflow present at the base commit. */
const gatePresent = () => ({ json: { path: WORKFLOW } })
const runs = (list) => ({ json: { workflow_runs: list } })

test('a baseline run for the base commit is the answer, and history is never walked', async (t) => {
  const host = await stub((request) =>
    request.url.startsWith(`/repos/sasjs/app/contents/${WORKFLOW}`)
      ? gatePresent()
      : request.url.startsWith(`${RUNS}?head_sha=${SHA.base}`)
        ? runs([{ id: 4242, conclusion: 'success' }])
        : null
  )
  t.after(() => host.stop())

  const result = await locate(host)

  assert.equal(result.code, 0, result.out)
  assert.deepEqual(result.keys, {
    'run-id': '4242',
    source: `the baseline published for the base commit ${SHA.base}`,
    missing: 'fail'
  })
  assert.ok(!host.seen.some((r) => r.url.includes('/commits')), 'a base with a baseline needs no ancestor')
  const content = host.seen.find((r) => r.url.includes('/contents/'))
  assert.equal(content.auth, 'Bearer token-123')
  assert.equal(content.apiVersion, '2022-11-28')
  assert.equal(content.accept, 'application/vnd.github+json')
})

test('the nearest ancestor in the commit graph wins, not whichever run is newest', async (t) => {
  // the defect this replaces: a workflow_dispatch of an old commit created a newer
  // run for an older tree, and the listing order put it ahead of the nearer ancestor.
  // The order here comes from the base commit's history, so the run's recency cannot
  // change the answer: near (id 70) has a successful run and far (id 99, a "newer"
  // run) does not win over it.
  const host = await stub((request) => {
    if (request.url.startsWith(`/repos/sasjs/app/contents/${WORKFLOW}`)) return gatePresent()
    if (request.url.startsWith(`${RUNS}?head_sha=${SHA.base}`))
      return runs([{ id: 1, conclusion: 'failure' }])
    if (request.url.startsWith(`/repos/sasjs/app/commits?sha=${SHA.base}`))
      return { json: [{ sha: SHA.base }, { sha: SHA.near }, { sha: SHA.far }] }
    if (request.url.startsWith(`${RUNS}?head_sha=${SHA.near}`))
      return runs([{ id: 70, conclusion: 'success' }])
    if (request.url.startsWith(`${RUNS}?head_sha=${SHA.far}`))
      return runs([{ id: 99, conclusion: 'success' }])
    return null
  })
  t.after(() => host.stop())

  const result = await locate(host)

  assert.equal(result.code, 0, result.out)
  assert.equal(result.keys['run-id'], '70')
  assert.equal(result.keys.missing, 'fail')
  assert.match(result.keys.source, new RegExp(`published for ${SHA.near}, the nearest ancestor`))
  assert.match(result.out, new RegExp(`::warning::.*${SHA.near}`))
  assert.ok(
    !host.seen.some((r) => r.url.includes(SHA.far)),
    'the search stops at the first ancestor with a baseline'
  )
  const commits = host.seen.find((r) => r.url.includes('/commits?'))
  assert.match(commits.url, /per_page=26$/, 'one bounded page of history, not the retention window')
})

test('an ancestor without a successful run is skipped, and the next one is asked', async (t) => {
  const host = await stub((request) => {
    if (request.url.startsWith(`/repos/sasjs/app/contents/${WORKFLOW}`)) return gatePresent()
    if (request.url.startsWith(`${RUNS}?head_sha=${SHA.base}`)) return runs([])
    if (request.url.startsWith(`/repos/sasjs/app/commits?sha=${SHA.base}`))
      return { json: [{ sha: SHA.base }, { sha: SHA.near }, { sha: SHA.far }, { sha: SHA.older }] }
    if (request.url.startsWith(`${RUNS}?head_sha=${SHA.near}`))
      return runs([{ id: 2, conclusion: 'failure' }, { id: 3, conclusion: null }])
    if (request.url.startsWith(`${RUNS}?head_sha=${SHA.far}`))
      return runs([{ id: 8, conclusion: 'success' }])
    return null
  })
  t.after(() => host.stop())

  const result = await locate(host)

  assert.equal(result.code, 0, result.out)
  assert.equal(result.keys['run-id'], '8')
  assert.ok(!host.seen.some((r) => r.url.includes(SHA.older)), 'it stops at the one that answered')
})

test('a base commit that predates the workflow is skipped without listing a single run', async (t) => {
  const host = await stub(() => ({ status: 404, json: { message: 'Not Found' } }))
  t.after(() => host.stop())

  const result = await locate(host)

  assert.equal(result.code, 0, result.out)
  assert.deepEqual(result.keys, { 'run-id': '', source: '', missing: 'skip' })
  assert.match(result.out, /predates the coverage-baseline\.yml workflow/)
  assert.equal(host.seen.length, 1, 'the workflow file decides it, and nothing else is asked')
  assert.match(host.seen[0].url, new RegExp(`/contents/${WORKFLOW}\\?ref=${SHA.base}$`))
})

test('no baseline anywhere is a failure, and the search is bounded', async (t) => {
  // every sha a distinct valid commit sha, in history order, the base commit first
  const listed = Array.from({ length: 26 }, (_, index) => index.toString(16).padStart(40, '0'))
  listed[0] = SHA.base

  const host = await stub((request) => {
    if (request.url.startsWith(`/repos/sasjs/app/contents/${WORKFLOW}`)) return gatePresent()
    if (request.url.startsWith(`/repos/sasjs/app/commits?sha=${SHA.base}`)) return { json: listed.map((sha) => ({ sha })) }
    if (request.url.startsWith(RUNS)) return runs([])
    return null
  })
  t.after(() => host.stop())

  const result = await locate(host)

  assert.equal(result.code, 0, result.out)
  assert.deepEqual(result.keys, { 'run-id': '', source: '', missing: 'fail' })
  assert.equal(
    host.seen.filter((r) => r.url.startsWith('/repos/sasjs/app/commits')).length,
    1,
    'one page of history, not a walk of the whole retention window'
  )
  assert.equal(
    host.seen.filter((r) => r.url.startsWith(RUNS)).length,
    26,
    'the base commit once plus at most 25 ancestors'
  )
})

test('a malformed commit sha is a usage error, before any request', async (t) => {
  const host = await stub(() => null)
  t.after(() => host.stop())

  const result = await locate(host, { base: 'not-a-sha' })

  assert.equal(result.code, 2)
  assert.match(result.out, /--coverage-base-sha must be a commit sha/)
  assert.equal(host.seen.length, 0, 'a sha the API would refuse is not asked about')
})

test('the locator needs its base commit, and the base commit needs the locator', async (t) => {
  const host = await stub(() => null)
  t.after(() => host.stop())

  const missing = await locate(host, { base: null })
  assert.equal(missing.code, 2)
  assert.match(missing.out, /--coverage-locate needs --coverage-base-sha/)

  const cwd = mkdtempSync(join(tmpdir(), 'locate-'))
  await assert.rejects(
    execFileAsync('node', [CLI, '--repo-dir', cwd, '--coverage-base-sha', SHA.base], {
      encoding: 'utf8',
      env: { ...process.env, ...Object.fromEntries(CI_VARS.map((name) => [name, ''])) }
    }),
    (error) => {
      assert.equal(error.code, 2)
      assert.match(String(error.stderr), /--coverage-base-sha needs --coverage-locate/)
      return true
    }
  )

  // the base summary path is named by either half of the gate and by nothing else
  await assert.rejects(
    execFileAsync('node', [CLI, '--repo-dir', cwd, '--coverage-base', 'coverage-base/x.json'], {
      encoding: 'utf8',
      env: { ...process.env, ...Object.fromEntries(CI_VARS.map((name) => [name, ''])) }
    }),
    (error) => {
      assert.equal(error.code, 2)
      assert.match(String(error.stderr), /--coverage-base needs --coverage-ratchet or --coverage-locate/)
      return true
    }
  )
})

test('a commit listing that carries something other than a sha is refused, not written out', async (t) => {
  // the source string is built from what the API returned and is written to
  // GITHUB_OUTPUT: a value carrying a newline would write a second key there, and a
  // value carrying shell syntax would reach the caller through its outputs
  const host = await stub((request) => {
    if (request.url.startsWith(`/repos/sasjs/app/contents/${WORKFLOW}`)) return gatePresent()
    if (request.url.startsWith(`${RUNS}?head_sha=${SHA.base}`)) return runs([])
    if (request.url.startsWith(`/repos/sasjs/app/commits?sha=${SHA.base}`))
      return { json: [{ sha: SHA.base }, { sha: `${SHA.near}\nrun-id=evil` }] }
    return null
  })
  t.after(() => host.stop())

  const result = await locate(host)

  assert.equal(result.code, 2)
  assert.match(result.out, /carries something that is not a commit sha/)
  assert.deepEqual(result.keys, {}, 'nothing was written to the output file')
})

test('a runs listing that is not the documented shape is refused', async (t) => {
  const host = await stub((request) =>
    request.url.startsWith(`/repos/sasjs/app/contents/${WORKFLOW}`) ? gatePresent() : { json: { items: [] } }
  )
  t.after(() => host.stop())

  const result = await locate(host)

  assert.equal(result.code, 2)
  assert.match(result.out, /workflow runs listing is not the shape GitHub documents/)
})

test('the documented env pattern carries a note with shell characters into the comment untouched', () => {
  // The consumer step passes the locator's `source` to the ratchet through `env:`,
  // never interpolated into `run:`. A note with a quote and a command substitution is
  // the case where the two differ: interpolated it breaks the quoting and executes,
  // passed through the environment it is just text - and the tool must not mangle it.
  const cwd = mkdtempSync(join(tmpdir(), 'note-'))
  mkdirSync(join(cwd, 'coverage'), { recursive: true })
  mkdirSync(join(cwd, 'coverage-base'), { recursive: true })
  const report = (pct) =>
    JSON.stringify({
      total: {
        statements: { pct },
        branches: { pct },
        functions: { pct },
        lines: { pct }
      }
    })
  writeFileSync(join(cwd, 'coverage', 'coverage-summary.json'), report(90))
  writeFileSync(join(cwd, 'coverage-base', 'coverage-summary.json'), report(90))

  const pwned = join(cwd, 'pwned')
  const hostile = `the baseline $(touch ${pwned}) "quoted"`
  const result = spawnSync(
    'bash',
    [
      '-c',
      'node "$CLI" --repo-dir "$REPO" --coverage-ratchet --coverage-markdown coverage-comment.md ' +
        '--coverage-note "Compared against $COVERAGE_NOTE."'
    ],
    {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        CLI,
        REPO: cwd,
        COVERAGE_NOTE: hostile,
        ...Object.fromEntries(CI_VARS.map((name) => [name, '']))
      }
    }
  )

  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`)
  assert.equal(existsSync(pwned), false, 'the note was executed as shell')
  const comment = readFileSync(join(cwd, 'coverage-comment.md'), 'utf8')
  assert.ok(
    comment.includes(`Compared against ${hostile}.`),
    `the note must arrive verbatim, got: ${comment.split('\n').slice(0, 6).join(' | ')}`
  )
})

test('input that cannot be asked about is refused before the first request', async (t) => {
  const host = await stub(() => null)
  t.after(() => host.stop())

  const noHost = await locate(host, { argv: ['--host', 'gitlab'] })
  assert.equal(noHost.code, 2)
  assert.match(noHost.out, /--coverage-locate supports github and gitea only/)

  const badRepo = await locate(host, { repo: 'not-a-repo' })
  assert.equal(badRepo.code, 2)
  assert.match(badRepo.out, /--coverage-locate needs --repo owner\/name/)

  const noToken = await locate(host, { env: { GH_TOKEN: '' } })
  assert.equal(noToken.code, 2)
  assert.match(noToken.out, /no token: set GH_TOKEN/)

  const plain = await locate(host, { apiUrl: 'http://example.com' })
  assert.equal(plain.code, 2)
  assert.match(plain.out, /--api-url must be https, or http on loopback/)

  const malformed = await locate(host, { apiUrl: 'not a url' })
  assert.equal(malformed.code, 2)
  assert.match(malformed.out, /is not a URL/)

  assert.equal(host.seen.length, 0, 'none of these reached the API')
})

test('a workflow the runs endpoint does not know is no runs, not a crash', async (t) => {
  const host = await stub((request) => {
    if (request.url.startsWith(`/repos/sasjs/app/contents/${WORKFLOW}`)) return gatePresent()
    if (request.url.startsWith('/repos/sasjs/app/commits?'))
      return { json: [{ sha: SHA.base }, { sha: SHA.near }] }
    return { status: 404, json: { message: 'Not Found' } }
  })
  t.after(() => host.stop())

  const result = await locate(host)

  assert.equal(result.code, 0, result.out)
  assert.deepEqual(result.keys, { 'run-id': '', source: '', missing: 'fail' })
})

test('a contents probe that fails for another reason is the error it is', async (t) => {
  const host = await stub(() => ({ status: 500, json: { message: 'Server Error' } }))
  t.after(() => host.stop())

  const result = await locate(host)

  assert.equal(result.code, 2)
  assert.match(result.out, /answered 500/)
  assert.deepEqual(result.keys, {}, 'a failed probe is not a skip')
})


// --- Gitea -----------------------------------------------------------------
//
// On Gitea there is no artifact to download: Gitea's Actions artifact API lists
// only finalized v4 artifacts and the runner cannot upload them, so the baseline
// is a file on a branch - coverage-baselines/<sha>.json on coverage-baselines -
// and the locator writes the summary it found to --coverage-base itself.

const GITEA = '/api/v1'
const GITEA_WORKFLOW = '.gitea/workflows/coverage-baseline.yml'
const GITEA_BASELINE = `${GITEA}/repos/sasjs/app/contents/coverage-baselines/`

/** A contents API entry holding the given text, the way Gitea answers. */
const contents = (text) => ({ json: { encoding: 'base64', content: Buffer.from(text).toString('base64') } })
const summary = (pct) =>
  JSON.stringify(
    {
      total: {
        statements: { pct },
        branches: { pct },
        functions: { pct },
        lines: { pct }
      }
    },
    null,
    2
  )

const gitea = (host, options = {}) =>
  locate(host, {
    ...options,
    apiUrl: `${host.base}${GITEA}`,
    env: { GITEA_TOKEN: 'token-123', ...(options.env || {}) },
    argv: ['--host', 'gitea', ...(options.argv || [])]
  })

test('gitea: the baseline file for the base commit is written to --coverage-base', async (t) => {
  const body = summary(91.5)
  const host = await stub((request) => {
    if (request.url === `${GITEA}/repos/sasjs/app/contents/${GITEA_WORKFLOW}?ref=${SHA.base}`)
      return { json: { path: GITEA_WORKFLOW } }
    if (request.url.startsWith(`${GITEA_BASELINE}${SHA.base}.json?ref=coverage-baselines`))
      return contents(body)
    return null
  })
  t.after(() => host.stop())

  const result = await gitea(host)

  assert.equal(result.code, 0, result.out)
  assert.deepEqual(result.keys, {
    'run-id': '',
    source: `the baseline published for the base commit ${SHA.base}`,
    missing: 'fail'
  })
  assert.equal(
    readFileSync(join(result.cwd, 'coverage-base', 'coverage-summary.json'), 'utf8'),
    `${body}\n`
  )
  assert.ok(!host.seen.some((r) => r.url.includes('/commits')), 'a base with a baseline needs no ancestor')
  assert.equal(host.seen[0].auth, 'token token-123')
  assert.match(host.seen[0].url, new RegExp(`${GITEA_WORKFLOW}\\?ref=${SHA.base}$`))
})

test('gitea: a base commit that predates the workflow skips with one request and clears a stale summary', async (t) => {
  const host = await stub(() => ({ status: 404, json: { message: 'Not Found' } }))
  t.after(() => host.stop())

  const stale = mkdtempSync(join(tmpdir(), 'locate-gitea-'))
  mkdirSync(join(stale, 'coverage-base'), { recursive: true })
  const staleFile = join(stale, 'coverage-base', 'coverage-summary.json')
  writeFileSync(staleFile, summary(99))

  // locate() makes its own cwd; run this case with that one so the stale file can
  // be planted before the lookup removes it
  const out = join(stale, 'github-output')
  writeFileSync(out, '')
  const run = await execFileAsync(
    'node',
    [
      CLI,
      '--coverage-locate',
      '--repo-dir',
      stale,
      '--host',
      'gitea',
      '--api-url',
      `${host.base}${GITEA}`,
      '--repo',
      'sasjs/app',
      '--coverage-base-sha',
      SHA.base,
      '--output',
      out
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        ...Object.fromEntries(CI_VARS.map((name) => [name, ''])),
        GH_TOKEN: 'token-123',
        GITEA_TOKEN: 'token-123'
      }
    }
  )

  assert.equal(run.stderr, '')
  assert.deepEqual(parse(readFileSync(out, 'utf8')), { 'run-id': '', source: '', missing: 'skip' })
  assert.equal(existsSync(staleFile), false, 'a summary from an earlier run must not survive')
  assert.equal(host.seen.length, 1, 'the workflow file decides it, and nothing else is asked')
})

test('gitea: the nearest ancestor in the base commit history is chosen, and the search stops there', async (t) => {
  const host = await stub((request) => {
    if (request.url === `${GITEA}/repos/sasjs/app/contents/${GITEA_WORKFLOW}?ref=${SHA.base}`)
      return { json: { path: GITEA_WORKFLOW } }
    if (request.url.startsWith(`${GITEA}/repos/sasjs/app/commits?sha=${SHA.base}`))
      return { json: [{ sha: SHA.base }, { sha: SHA.near }, { sha: SHA.far }] }
    if (request.url.startsWith(`${GITEA_BASELINE}${SHA.base}.json`)) return { status: 404, json: {} }
    if (request.url.startsWith(`${GITEA_BASELINE}${SHA.near}.json`)) return contents(summary(88))
    if (request.url.startsWith(`${GITEA_BASELINE}${SHA.far}.json`)) return contents(summary(77))
    return null
  })
  t.after(() => host.stop())

  const result = await gitea(host)

  assert.equal(result.code, 0, result.out)
  assert.equal(result.keys['run-id'], '')
  assert.equal(result.keys.missing, 'fail')
  assert.match(result.keys.source, new RegExp(`published for ${SHA.near}, the nearest ancestor`))
  assert.match(result.out, new RegExp(`::warning::.*${SHA.near}`))
  assert.equal(
    readFileSync(join(result.cwd, 'coverage-base', 'coverage-summary.json'), 'utf8'),
    `${summary(88)}\n`
  )
  assert.ok(!host.seen.some((r) => r.url.includes(SHA.far)), 'the search stops at the first ancestor with a baseline')
  const commits = host.seen.find((r) => r.url.includes('/commits?'))
  assert.match(commits.url, /limit=26$/, 'one bounded page of history')
})

test('gitea: no baseline anywhere is a failure, and no summary is written', async (t) => {
  const host = await stub((request) => {
    if (request.url === `${GITEA}/repos/sasjs/app/contents/${GITEA_WORKFLOW}?ref=${SHA.base}`)
      return { json: { path: GITEA_WORKFLOW } }
    if (request.url.startsWith(`${GITEA}/repos/sasjs/app/commits?sha=${SHA.base}`))
      return { json: [{ sha: SHA.base }, { sha: SHA.near }] }
    return { status: 404, json: {} }
  })
  t.after(() => host.stop())

  const result = await gitea(host)

  assert.equal(result.code, 0, result.out)
  assert.deepEqual(result.keys, { 'run-id': '', source: '', missing: 'fail' })
  assert.equal(existsSync(join(result.cwd, 'coverage-base', 'coverage-summary.json')), false)
})

test('gitea: a malformed baseline file is a usage error, and nothing is written', async (t) => {
  const host = await stub((request) => {
    if (request.url === `${GITEA}/repos/sasjs/app/contents/${GITEA_WORKFLOW}?ref=${SHA.base}`)
      return { json: { path: GITEA_WORKFLOW } }
    if (request.url.startsWith(`${GITEA_BASELINE}${SHA.base}.json`)) return contents('not json')
    return null
  })
  t.after(() => host.stop())

  const result = await gitea(host)

  assert.equal(result.code, 2)
  assert.match(result.out, /is not a JSON report/)
  assert.equal(existsSync(join(result.cwd, 'coverage-base', 'coverage-summary.json')), false)
})

test('gitea: a summary without a total entry is refused', async (t) => {
  const host = await stub((request) => {
    if (request.url === `${GITEA}/repos/sasjs/app/contents/${GITEA_WORKFLOW}?ref=${SHA.base}`)
      return { json: { path: GITEA_WORKFLOW } }
    if (request.url.startsWith(`${GITEA_BASELINE}${SHA.base}.json`)) return contents('{"files":{}}')
    return null
  })
  t.after(() => host.stop())

  const result = await gitea(host)

  assert.equal(result.code, 2)
  assert.match(result.out, /carries no `total` entry/)
})

test('gitea: GITEA_TOKEN wins, GITHUB_TOKEN is the fallback, and a custom --coverage-base is honoured', async (t) => {
  const host = await stub((request) => {
    if (request.url === `${GITEA}/repos/sasjs/app/contents/${GITEA_WORKFLOW}?ref=${SHA.base}`)
      return { json: { path: GITEA_WORKFLOW } }
    if (request.url.startsWith(`${GITEA_BASELINE}${SHA.base}.json`)) return contents(summary(90))
    return null
  })
  t.after(() => host.stop())

  const fallback = await gitea(host, { env: { GITEA_TOKEN: '', GITHUB_TOKEN: 'github-token-456' } })
  assert.equal(fallback.code, 0, fallback.out)
  assert.equal(host.seen.at(-1).auth, 'token github-token-456')

  const custom = await gitea(host, { argv: ['--coverage-base', 'elsewhere/base.json'] })
  assert.equal(custom.code, 0, custom.out)
  assert.equal(existsSync(join(custom.cwd, 'elsewhere', 'base.json')), true)
  assert.equal(existsSync(join(custom.cwd, 'coverage-base', 'coverage-summary.json')), false)
})

test('gitea: a baseline lookup that fails for another reason is the error it is', async (t) => {
  const host = await stub((request) => {
    if (request.url === `${GITEA}/repos/sasjs/app/contents/${GITEA_WORKFLOW}?ref=${SHA.base}`)
      return { json: { path: GITEA_WORKFLOW } }
    return { status: 500, json: { message: 'Server Error' } }
  })
  t.after(() => host.stop())

  const result = await gitea(host)

  assert.equal(result.code, 2)
  assert.match(result.out, /answered 500/)
  assert.equal(existsSync(join(result.cwd, 'coverage-base', 'coverage-summary.json')), false)
})
