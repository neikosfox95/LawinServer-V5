'use strict'

const express = require('express')
const {randomUUID} = require('node:crypto')
const {Sessions, responseMode, parser} = require('./policies')

// Accept explicit major.xx or a single Release token from the client.
// Never parse builds as decimal numbers or guess a missing minor digit.
function readBuild(req) {
  if (req.headersDistinct['user-agent']?.length > 1) return null
  const direct = req.get('x-build')
  const agent = req.get('user-agent') || ''
  const releases = [...agent.matchAll(/\bRelease-([^+\s/]+)/gi)]
  const raw = direct ?? releases[0]?.[1]
  if (!raw || releases.length > 1 || !/^\d{1,3}\.\d{2}$/.test(raw)) return null
  const normalize = value => value.replace(/^0+(?=\d)/, '')
  if (releases.length && normalize(releases[0][1]) !== normalize(raw)) return null
  return normalize(raw)
}

function createApp({deliver, accounts, profiles = new Map()}) {
  // Each key is a server-configured bearer token, never an account supplied in JSON.
  if (!(accounts instanceof Map) || !accounts.size ||
      [...accounts].some(([key, owner]) => typeof key !== 'string' || !/^\S+$/.test(key) ||
        typeof owner !== 'string' || !owner.trim())) throw Error('Invalid account configuration')
  const sessions = new Sessions()
  const app = express()
  app.disable('x-powered-by')
  app.get('/health', (req, res) => res.json({status:'ok'}))
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    const token = /^Bearer (\S+)$/i.exec(req.get('authorization') || '')?.[1]
    if (!accounts.has(token)) return res.status(401).set('WWW-Authenticate','Bearer').end()
    res.locals.owner = accounts.get(token)
    next()
  })

  const path = '/sessions/:id'
  function loadSession(req, res, next) {
    try {
      res.locals.build = sessions.lookup(req.params.id, res.locals.owner)
    } catch {
      return res.status(404).json({error:'Session unavailable'})
    }
    next()
  }

  if (deliver) {
    app.get(path + '/CloudDir/:kind/:asset', loadSession, async (req, res) => {
      try {
        const result = await deliver(res.locals.build, req.params.kind, req.params.asset)
        if (!result) return res.sendStatus(404)
        // The session may have closed during remote I/O.
        try {
          sessions.lookup(req.params.id, res.locals.owner)
        } catch {
          return res.sendStatus(404)
        }
        res.set('X-Content-Source', result.source)
        res.set('X-Content-Type-Options', 'nosniff')
        res.type('application/octet-stream').send(result.data)
      } catch {
        res.status(502).json({error:'Content unavailable'})
      }
    })
  }

  function query(res, revision) {
    const {owner, build} = res.locals
    const profile = profiles.get(owner) ?? {rvn:0, commandRevision:0, items:{}}
    const mode = responseMode(build, revision, profile)
    // Read-only query. An up-to-date client needs no operations.
    return {build, mode, rvn:profile.rvn, commandRevision:profile.commandRevision,
      changes:mode === 'delta' ? [] : [{type:'fullProfileUpdate', profile}]}
  }

  function requireJSON(req, res, next) {
    if (!req.is('application/json')) return res.sendStatus(415)
    next()
  }

  // Select exactly one parser per endpoint. Resolve the session after body
  // parsing so a DELETE during a slow upload takes effect before any read.
  app.post(path + '/profile/bulk', requireJSON, parser(true), loadSession, (req, res) => {
    const revisions = req.body?.revisions
    if (!Array.isArray(revisions) || !revisions.length || revisions.length > 100)
      return res.status(400).json({error:'Expected 1 to 100 revisions'})
    // Include at most one snapshot, even if every comparison misses.
    const modes = revisions.map(revision => query(res, revision).mode)
    const {build, rvn, commandRevision, changes} = query(res, undefined)
    res.json({build, rvn, commandRevision, modes, changes:modes.includes('full') ? changes : []})
  })
  app.post('/sessions', parser(), (req, res) => {
    const build = readBuild(req)
    if (!build) return res.status(400).json({error:'Expected one unambiguous major.xx build'})
    const id = randomUUID()
    sessions.open(id, res.locals.owner, build)
    res.location('/sessions/' + id).status(201).json({id, build})
  })
  app.get(path, loadSession, (req, res) => {
    res.json({id:req.params.id, build:res.locals.build})
  })
  app.delete(path, loadSession, (req, res) => {
    sessions.close(req.params.id, res.locals.owner)
    res.sendStatus(204)
  })
  app.post(path + '/profile', requireJSON, parser(), loadSession, (req, res) => {
    if (Array.isArray(req.body)) return res.sendStatus(400)
    res.json(query(res, req.body?.revision))
  })
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err)
    const status = [400,413,415].includes(err.status) ? err.status : 500
    res.sendStatus(status)
  })
  return app
}

if (require.main === module) {
  const token = process.env.V5_TOKEN
  if (!token) throw Error('Set V5_TOKEN before starting the local server')
  const port = Number(process.env.PORT ?? 3000)
  const {V5_CATALOG, V5_ORIGIN, V5_ASSET_ROOT} = process.env
  let deliver
  if (V5_CATALOG || V5_ORIGIN || V5_ASSET_ROOT) {
    if (!V5_CATALOG || !V5_ORIGIN || !V5_ASSET_ROOT) throw Error('Incomplete content configuration')
    deliver = require('./content').createDelivery({
      origin:V5_ORIGIN, root:V5_ASSET_ROOT,
      assets:JSON.parse(require('node:fs').readFileSync(V5_CATALOG,'utf8'))
    })
  }
  const app = createApp({
    deliver,
    accounts:new Map([[token,'local']]),
    profiles:new Map([['local',{rvn:7,commandRevision:9,items:{}}]])
  })
  const server = app.listen(port,'127.0.0.1', () =>
    console.log('V5 listening on http://127.0.0.1:' + server.address().port))
}

module.exports = {createApp}
