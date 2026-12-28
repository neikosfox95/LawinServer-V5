'use strict'

const {test, before, after} = require('node:test')
const assert = require('node:assert/strict')
const {once} = require('node:events')
const {createApp} = require('./server')

const profile = {rvn:7, commandRevision:9, items:{sample:1}}
let server, base
before(async () => {
  server = createApp({
    accounts:new Map([['first','alice'],['second','bob']]),
    profiles:new Map([['alice',profile]])
  }).listen(0,'127.0.0.1')
  await once(server,'listening')
  base = 'http://127.0.0.1:' + server.address().port
})
after(() => server.close())

function call(path, method='GET', body, headers={}) {
  return fetch(base + path, {method, headers:{
    authorization:'Bearer first', 'content-type':'application/json', ...headers
  }, body:typeof body === 'string' ? body : JSON.stringify(body)})
}
async function open(build) {
  const response = await call('/sessions','POST',{}, {'x-build':build})
  assert.equal(response.status,201)
  const session = await response.json()
  assert.equal(response.headers.get('location'), '/sessions/' + session.id)
  return '/sessions/' + session.id
}

test('health is public, sessions require configured credentials', async () => {
  assert.equal((await fetch(base+'/health')).status,200)
  assert.equal((await fetch(base+'/sessions',{method:'POST'})).status,401)
  assert.equal((await call('/sessions','POST',{owner:'alice'},{authorization:'Bearer unknown'})).status,401)
})
test('normalize Release token and retain build on lookup', async () => {
  const r = await call('/sessions','POST',{}, {'user-agent':'Fortnite/++Fortnite+Release-012.20+CL-123 Windows'})
  assert.equal(r.status,201)
  const session = await r.json()
  assert.equal(session.build,'12.20')
  assert.deepEqual(await (await call('/sessions/'+session.id)).json(),session)
})
for (const [label,headers] of Object.entries({
  missing:{}, truncated:{'x-build':'12.2'}, suffix:{'x-build':'12.20beta'},
  conflicting:{'x-build':'12.19','user-agent':'Release-12.20'},
  ambiguous:{'user-agent':'Release-12.20 Release-12.19'}
})) test('reject '+label+' build', async () => {
  assert.equal((await call('/sessions','POST',{build:'12.20'},headers)).status,400)
})
test('a different owner cannot read, query or close a session', async () => {
  const path = await open('12.20')
  const other = {authorization:'Bearer second'}
  for (const [suffix,method] of [['','GET'],['/profile','POST'],['/profile/bulk','POST'],['','DELETE']])
    assert.equal((await call(path+suffix,method,method==='POST'?{revisions:[7]}:undefined,other)).status,404)
  assert.equal((await call(path)).status,200)
})
test('interleaved same-owner sessions isolate revisions and teardown', async () => {
  const [a,b] = await Promise.all(['12.19','12.20'].map(open))
  await Promise.all(Array.from({length:32},async (_,i) => {
    const path = i%2 ? a : b
    const revision = i%4 < 2 ? 7 : 9
    const r = await call(path+'/profile','POST',{revision},{'x-build':'13.00'})
    const match = revision === (path===a ? 7 : 9)
    assert.deepEqual(await r.json(),{build:path===a?'12.19':'12.20',rvn:7,commandRevision:9,
      mode:match?'delta':'full', changes:match?[]:[{type:'fullProfileUpdate',profile}]})
  }))
  assert.equal((await call(a,'DELETE')).status,204)
  assert.equal((await call(a,'DELETE')).status,404)
  assert.equal((await call(a+'/profile','POST',{})).status,404)
  assert.equal((await call(b)).status,200)
})
test('missing or invalid revisions return a full profile',async () => {
  const path = await open('12.21')
  for (const revision of [undefined,-1,'9',null,9.1]) {
    const r = await call(path+'/profile','POST',{revision})
    assert.deepEqual((await r.json()).changes,[{type:'fullProfileUpdate',profile}])
  }
})
test('batch comparisons preserve order and share a single snapshot',async () => {
  const path = await open('13.00')+'/profile/bulk'
  const result = await (await call(path,'POST',{revisions:[9,7,8]})).json()
  assert.deepEqual(result.modes,['delta','full','full'])
  assert.deepEqual(result.changes,[{type:'fullProfileUpdate',profile}])
  assert.deepEqual((await (await call(path,'POST',{revisions:[9]})).json()).changes,[])
  for (const revisions of [[],Array(101).fill(9),null])
    assert.equal((await call(path,'POST',{revisions})).status,400)
})
for (const [route,limit] of [['/profile',102400],['/profile/bulk',5242880]]) {
  test(route+' permits the exact byte limit and rejects one extra byte',async () => {
    const path = await open('12.20')+route
    const data = JSON.stringify({revision:9,revisions:[9]}).padEnd(limit)
    assert.equal((await call(path,'POST',data)).status,200)
    assert.equal((await call(path,'POST',data+' ')).status,413)
  })
  test(route+' rejects malformed JSON and unsupported media',async () => {
    const path = await open('12.20')+route
    assert.equal((await call(path,'POST','{')).status,400)
    assert.equal((await call(path,'POST','{}',{'content-type':'text/plain'})).status,415)
  })
}
