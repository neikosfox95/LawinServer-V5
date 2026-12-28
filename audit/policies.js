const express = require('express')
const axios = require('axios')
const {createHash} = require('node:crypto')
const {open} = require('node:fs/promises')
const {constants} = require('node:fs')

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

async function boundedRead(file, limit, size) {
  if (!constants.O_NOFOLLOW) throw Error('Safe file open unavailable')
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > limit || (size !== undefined && stat.size !== size))
      throw Error('Invalid fallback')
    const bytes = Buffer.alloc(stat.size)
    let offset = 0
    while (offset < bytes.length) {
      const {bytesRead} = await handle.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) throw Error('Incomplete fallback')
      offset += bytesRead
    }
    if ((await handle.stat()).size !== offset) throw Error('Fallback changed')
    return bytes
  } finally {
    await handle.close()
  }
}

async function resolveAsset({url,file,digest,timeout=1000,limit=1048576,size,httpsAgent}) {
  const valid = bytes => bytes.length<=limit && (size === undefined || bytes.length === size) &&
    createHash('sha256').update(bytes).digest('hex')===digest
  let reason
  try {
    const {data,status,headers} = await axios.get(url,{timeout,signal:AbortSignal.timeout(timeout),
      responseType:'arraybuffer',maxRedirects:0,maxContentLength:limit,proxy:false,
      httpsAgent,decompress:false,headers:{'Accept-Encoding':'identity'}})
    if (status===200 && (!headers['content-encoding'] || headers['content-encoding']==='identity') &&
        valid(data)) return {source:'remote',data}
    reason='invalid'
  } catch (e) {
    reason=e.response?.status || e.code || 'transport'
  }
  const data=await boundedRead(file,limit,size)
  if (!valid(data)) throw Error('Invalid fallback')
  return {source:'local',reason,data}
}
module.exports={Sessions,responseMode,parser,resolveAsset}
