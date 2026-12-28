'use strict'

const {test,before,after} = require('node:test')
const assert = require('node:assert/strict')
const {execFileSync} = require('node:child_process')
const {createHash} = require('node:crypto')
const {once} = require('node:events')
const {createServer} = require('node:https')
const fs = require('node:fs')
const {tmpdir} = require('node:os')
const {join} = require('node:path')
const {createDelivery} = require('./content')
const {createApp} = require('./server')

const root = fs.mkdtempSync(join(tmpdir(),'v5-content-'))
const hash = data => createHash('sha256').update(data).digest('hex')
const chunk = Buffer.alloc(2 * 1024 ** 2)
for (let i=0; i<chunk.length; i++) chunk[i] = i % 251
const manifest = Buffer.from(JSON.stringify({chunks:[{id:'sample',sha256:hash(chunk),size:chunk.length}]}))
const bytes = {manifest,chunk}
const assets = Object.entries(bytes).map(([kind,data]) => ({
  build:'12.20',kind,id:'sample',path:'/assets/'+kind,size:data.length,sha256:hash(data)
}))
const calls = []
let provider, api, base, session, config, mode, release
const headers = {authorization:'Bearer alice'}
async function open(build) {
  const res = await fetch(base+'/sessions',{method:'POST',headers:{...headers,'x-build':build}})
  assert.equal(res.status,201)
  return base+res.headers.get('location')
}
function get(kind, path=session, options={}) {
  return fetch(path+'/CloudDir/'+kind+'/sample',{headers,...options})
}
before(async () => {
  // A disposable, locally trusted certificate. No test key enters the repository.
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
    '-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1',
    '-keyout','key.pem','-out','cert.pem'],{cwd:root,stdio:'ignore'})
  const ca = fs.readFileSync(join(root,'cert.pem'))
  provider = createServer({cert:ca,key:fs.readFileSync(join(root,'key.pem'))}, (req,res) => {
    calls.push({url:req.url,authorization:req.headers.authorization})
    const data = bytes[req.url.split('/').pop()]
    switch (mode) {
      case 'down': return res.writeHead(503).end()
      case 'redirect': return res.writeHead(302,{location:'/forbidden'}).end()
      case 'oversize': res.write(data); return res.end('!')
      case 'short': return res.end(data.subarray(1))
      case 'wrong': return res.end(Buffer.alloc(data.length))
      case 'encoded': return res.writeHead(200,{'Content-Encoding':'gzip'}).end(data)
      case 'pending': return release(() => res.end(data))
      case 'slow': return
      default: return res.end(data)
    }
  }).listen(0,'127.0.0.1')
  await once(provider,'listening')
  config = {origin:'https://127.0.0.1:'+provider.address().port,root,assets,ca}
  api = createApp({accounts:new Map([['alice','a'],['bob','b']]),
    deliver:createDelivery(config)}).listen(0,'127.0.0.1')
  await once(api,'listening')
  base = 'http://127.0.0.1:'+api.address().port
  session = await open('12.20')
})
after(() => {
  for (const s of [provider,api]) {
    s?.close()
    s?.closeAllConnections()
  }
  fs.rmSync(root,{recursive:true,force:true})
})

test('configuration rejects unapproved URL forms and invalid catalog entries', () => {
  for (const origin of ['http://example.org','https://example.org/path','https://name@example.org'])
    assert.throws(() => createDelivery({...config,origin}))
  for (const path of ['//example.org/file','/../file','/%2e%2e/file','/file?token=x','/a\\b'])
    assert.throws(() => createDelivery({...config,assets:[{...assets[0],path}]}))
  for (const bad of [{id:'..'},{size:0},{size:4194305},{kind:'chunk',size:16777217},
    {sha256:'missing'},{build:'12.2'},{kind:'other'}])
    assert.throws(() => createDelivery({...config,assets:[{...assets[0],...bad}]}))
  assert.throws(() => createDelivery({...config,assets:[...assets,...assets]}))
})
test('no provider calls for missing credentials, wrong owner, build, kind or key', async () => {
  const n = calls.length
  assert.equal((await get('chunk',session,{headers:{}})).status,401)
  assert.equal((await get('chunk',session,{headers:{authorization:'Bearer bob'}})).status,404)
  assert.equal((await get('chunk',await open('12.19'))).status,404)
  assert.equal((await get('other')).status,404)
  assert.equal((await fetch(session+'/CloudDir/chunk/unknown',{headers})).status,404)
  assert.equal(calls.length,n)
})
for (const {kind,sha256,path} of assets) {
  const file = join(root,sha256)
  for (const scenario of ['ok','down','redirect','wrong','oversize','short','encoded']) {
    test(kind+' HTTPS '+scenario+' returns verified bytes',async () => {
      mode = scenario
      fs.writeFileSync(file,bytes[kind])
      const n = calls.length
      const res = await get(kind)
      assert.equal(res.status,200)
      assert.equal(res.headers.get('x-content-source'),scenario==='ok'?'remote':'local')
      assert.equal(res.headers.get('cache-control'),'no-store')
      assert.equal(hash(Buffer.from(await res.arrayBuffer())),sha256)
      assert.deepEqual(calls.slice(n),[{url:path,authorization:undefined}])
    })
  }
  test(kind+' untrusted TLS and deadline use verified local data',async () => {
    fs.writeFileSync(file,bytes[kind])
    mode='ok'
    const tls = await createDelivery({...config,ca:undefined})('12.20',kind,'sample')
    assert.equal(tls.source,'local')
    assert.match(tls.reason,/SELF_SIGNED/)
    mode='slow'
    const slow = await createDelivery({...config,timeout:150})('12.20',kind,'sample')
    assert.equal(slow.source,'local')
    assert.match(slow.reason,/ERR_CANCELED|ECONNABORTED|ETIMEDOUT/)
  })
  test(kind+' refuses missing, corrupt, oversized and symlinked local files',async () => {
    mode='down'
    const reject = async () => {
      const res = await get(kind)
      assert.equal(res.status,502)
      assert.deepEqual(await res.json(),{error:'Content unavailable'})
    }
    fs.rmSync(file,{force:true})
    await reject()
    fs.writeFileSync(file,Buffer.alloc(bytes[kind].length))
    await reject()
    fs.truncateSync(file,64*1024**2)
    await reject()
    fs.unlinkSync(file)
    fs.writeFileSync(file+'.other',bytes[kind])
    fs.symlinkSync(file+'.other',file)
    try { await reject() } finally { fs.unlinkSync(file) }
  })
}
test('closing a session during download prevents delivery',{timeout:6000},async () => {
  mode='pending'
  const waiting = new Promise(resolve => {release=resolve})
  const response = get('manifest')
  const finish = await waiting
  assert.equal((await fetch(session,{headers,method:'DELETE'})).status,204)
  finish()
  assert.equal((await response).status,404)
})

test('configured size ceilings accept exact 4 MiB and 16 MiB local files',async () => {
  mode='down'
  for (const item of assets) {
    const size = (item.kind==='manifest'?4:16)*1024**2
    const data = Buffer.alloc(size,97)
    const sha256 = hash(data)
    fs.writeFileSync(join(root,sha256),data)
    const deliver = createDelivery({...config,assets:[{...item,size,sha256}]})
    const result = await deliver(item.build,item.kind,item.id)
    assert.equal(result.source,'local')
    assert.equal(hash(result.data),sha256)
  }
})

test('CLI loads catalog and delivers over trusted HTTPS',{timeout:10000}, async t => {
  mode='ok'
  const catalog = join(root,'catalog.json')
  fs.writeFileSync(catalog,JSON.stringify(assets))
  const child = require('node:child_process').spawn(process.execPath,['server.js'],{
    cwd:__dirname,env:{...process.env,PORT:'0',V5_TOKEN:'alice',V5_CATALOG:catalog,
      V5_ASSET_ROOT:root,V5_ORIGIN:config.origin,NODE_EXTRA_CA_CERTS:join(root,'cert.pem')}
  })
  t.after(() => child.kill())
  const [line] = await once(child.stdout,'data')
  const url = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0]
  const created = await fetch(url+'/sessions',{method:'POST',headers:{...headers,'x-build':'12.20'}})
  assert.equal(created.status,201)
  const res = await get('manifest',url+created.headers.get('location'))
  assert.equal(res.headers.get('x-content-source'),'remote')
  assert.deepEqual(Buffer.from(await res.arrayBuffer()),manifest)
})

test('partial CLI configuration refuses startup',() => {
  const {status,stderr} = require('node:child_process').spawnSync(process.execPath,['server.js'],{
    cwd:__dirname,env:{V5_TOKEN:'local',V5_ORIGIN:config.origin},encoding:'utf8',timeout:3000
  })
  assert.equal(status,1)
  assert.match(stderr,/Incomplete content configuration/)
})
