'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const {spawn} = require('node:child_process')
const {once} = require('node:events')
const {randomUUID} = require('node:crypto')

test('standalone service opens, queries and closes a session', {timeout:10000}, async t => {
  const token = randomUUID()
  const child = spawn(process.execPath,['server.js'],{
    cwd:__dirname, env:{...process.env,PORT:'0',V5_TOKEN:token}
  })
  t.after(() => child.kill())
  const [line] = await once(child.stdout,'data')
  const url = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0]
  const headers = {authorization:'Bearer '+token,'x-build':'12.20','content-type':'application/json'}
  const response = await fetch(url+'/sessions',{headers,method:'POST',body:'{}'})
  assert.equal(response.status,201)
  const path = url + response.headers.get('location')
  const result = await fetch(path+'/profile',{headers,method:'POST',body:'{"revision":9}'})
  assert.equal((await result.json()).mode,'delta')
  assert.equal((await fetch(path,{headers,method:'DELETE'})).status,204)
  assert.equal((await fetch(path,{headers})).status,404)
})
