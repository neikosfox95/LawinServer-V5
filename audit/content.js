'use strict'

const {realpathSync, statSync} = require('node:fs')
const {join} = require('node:path')
const {Agent} = require('node:https')
const {resolveAsset} = require('./policies')

const caps = new Map([['manifest', 4 * 1024 ** 2], ['chunk', 16 * 1024 ** 2]])
const identifier = /^[A-Za-z0-9_-]{1,128}$/
const assetKey = (build, kind, id) => JSON.stringify([build, kind, id])

// Operator configuration is separate from the catalog. No request values
// participate in filesystem paths, outgoing URLs or upstream headers.
function createDelivery({origin, root, assets, timeout=5000, ca}) {
  const base = new URL(origin)
  if (base.protocol !== 'https:' || origin !== base.origin ||
      !Number.isInteger(timeout) || timeout < 1 || timeout > 30000)
    throw Error('Invalid HTTPS origin or timeout')
  const directory = realpathSync(root)
  if (!statSync(directory).isDirectory() || !Array.isArray(assets) || !assets.length)
    throw Error('Invalid asset catalog or directory')
  const httpsAgent = new Agent({ca, rejectUnauthorized:true, keepAlive:false})
  const entries = new Map()
  for (const {build,kind,id,path,size,sha256} of assets) {
    const key = assetKey(build,kind,id)
    if (typeof build !== 'string' || !/^(0|[1-9]\d{0,2})\.\d{2}$/.test(build) ||
        !caps.has(kind) || typeof id !== 'string' || !identifier.test(id) ||
        typeof path !== 'string' || !/^\/(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*$/.test(path) ||
        !Number.isSafeInteger(size) || size < 1 || size > caps.get(kind) ||
        typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256) || entries.has(key))
      throw Error('Invalid or duplicate catalog entry')
    entries.set(key, {url:new URL(path,base).href, file:join(directory,sha256),
      digest:sha256, size, limit:size, timeout, httpsAgent})
  }
  return async function deliver(build,kind,id) {
    const entry = entries.get(assetKey(build,kind,id))
    if (!entry) return null
    return resolveAsset(entry)
  }
}

module.exports = {createDelivery}
