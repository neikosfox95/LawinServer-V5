const express = require('express')
const axios = require('axios')
const {createHash} = require('node:crypto')
const {readFile} = require('node:fs/promises')

class Sessions {
  #entries = new Map()
  open(id, owner, build) {
    if (![id,owner,build].every(v=>typeof v==='string' && v.trim()) || this.#entries.has(id))
      throw Error('Invalid or duplicate session')
    this.#entries.set(id,{owner,build})
  }
  lookup(id,owner) {
    const record = this.#entries.get(id)
    if (!record || record.owner!==owner) throw Error('Session unavailable')
    return record.build
  }
  close(id,owner) {
    this.lookup(id,owner)
    this.#entries.delete(id)
  }
}

function responseMode(build, client, profile) {
  if (typeof build!=='string' || !/^\d{1,3}\.\d{2}$/.test(build)) throw Error('Expected major.xx')
  const [major,minor] = build.split('.').map(Number)
  const expected = major>12 || (major===12 && minor>=20) ? profile.commandRevision : profile.rvn
  return Number.isSafeInteger(client) && client>=0 && client===expected ? 'delta':'full'
}

function parser(large=false) {
  return express.json({limit:large?'5mb':'100kb',inflate:false})
}

async function resolveAsset({url,file,digest,timeout=1000,limit=1048576}) {
  // Only trusted fixture configuration supplies URLs, file paths and digests.
  const valid = bytes => bytes.length<=limit && createHash('sha256').update(bytes).digest('hex')===digest
  let reason
  try {
    const {data,status} = await axios.get(url,{timeout,signal:AbortSignal.timeout(timeout),
      responseType:'arraybuffer',maxRedirects:0,maxContentLength:limit,proxy:false})
    if (status===200 && valid(data)) return {source:'remote',data}
    reason='invalid'
  } catch (e) {
    reason=e.response?.status || e.code || 'transport'
  }
  const data=await readFile(file)
  if (!valid(data)) throw Error('Invalid fallback')
  return {source:'local',reason,data}
}
module.exports={Sessions,responseMode,parser,resolveAsset}
