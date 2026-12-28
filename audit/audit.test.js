const {test,before,after}=require('node:test')
const a=require('node:assert/strict')
const express=require('express')
const fs=require('node:fs')
const {createHash}=require('node:crypto')
const {Sessions,responseMode,parser,resolveAsset}=require('./policies')
let server,base,dir
before(async()=>{
  dir=fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'audit-'))
  const app=express()
  for(const path of ['/bulk','/regular']) app.post(path,parser(path==='/bulk'),(req,res)=>res.sendStatus(204))
  app.use((err,req,res,next)=>res.sendStatus(err.status||500))
  app.get('/:mode/:kind',(req,res)=>{
    const {mode,kind}=req.params
    if(mode==='slow') return
    if(mode==='redirect') return res.redirect('/ok/'+kind)
    if(mode==='down') return res.sendStatus(503)
    res.send(mode==='ok'?kind:mode==='large'?'x'.repeat(500):'bad')
  })
  server=app.listen(0,'127.0.0.1')
  await require('node:events').once(server,'listening')
  base='http://127.0.0.1:'+server.address().port
})
after(()=>{server.close();server.closeAllConnections();fs.rmSync(dir,{recursive:true})})
test('negative control shared slot loses A after B',()=>{
  let slot
  const issue=b=>{slot=b}
  issue('A'); issue('B'); a.notEqual(slot,'A')
})
test('100 interleaved session reads retain build',async()=>{
  const s=new Sessions()
  await Promise.all(Array.from({length:100},async(_,i)=>{
    const id=String(i), build=i%2?'12.19':'12.20'
    s.open(id,'user',build)
    await new Promise(r=>setImmediate(r))
    a.equal(s.lookup(id,'user'),build)
  }))
})
test('owner, duplicate and closed session checks',()=>{
  const s=new Sessions()
  s.open('a','p','1')
  a.throws(()=>s.open('a','p','2'))
  a.throws(()=>s.lookup('a','q'))
  s.close('a','p')
  a.throws(()=>s.lookup('a','p'))
})
for(const [v,r] of [['12.19',7],['12.20',9],['12.21',9],['13.00',9]]) test('revision '+v,()=>{
  const compare=x=>responseMode(v,x,{rvn:7,commandRevision:9})
  a.equal(compare(r),'delta')
  for(const x of [16-r,-1,undefined,r+1]) a.equal(compare(x),'full')
})
test('ambiguous numeric build rejected',()=>a.throws(()=>responseMode(12.2,7,{})))
const cap=5*1024*1024
for(const [route,n,status] of [['bulk',cap-1,204],['bulk',cap,204],['bulk',cap+1,413],['regular',102401,413],['bulk',1,400]])
  test(route+' '+n+' bytes -> '+status,async()=>{
    const body=n===1?'{':JSON.stringify({x:'x'.repeat(n-8)})
    a.equal(Buffer.byteLength(body),n)
    const res=await fetch(base+'/'+route,{method:'POST',headers:{'content-type':'application/json'},body})
    a.equal(res.status,status)
  })
for(const kind of ['manifest','chunk']){
  for(const mode of ['ok','down','slow','redirect','bad','large','missing','corrupt']) test(kind+' '+mode,async()=>{
    const file=dir+'/'+kind+mode
    if(mode!=='missing') fs.writeFileSync(file,mode==='corrupt'?'wrong':kind)
    const get=()=>resolveAsset({url:base+'/'+(mode==='missing'||mode==='corrupt'?'down':mode)+'/'+kind,
      file,digest:createHash('sha256').update(kind).digest('hex'),limit:100,timeout:mode==='slow'?100:2000})
    if(mode==='missing') return a.rejects(get,{code:'ENOENT'})
    if(mode==='corrupt') return a.rejects(get,/Invalid fallback/)
    const result=await get()
    a.equal(result.source,mode==='ok'?'remote':'local')
    a.equal(result.data.toString(),kind)
    if(mode==='slow') a.ok(['ERR_CANCELED','ECONNABORTED','ETIMEDOUT'].includes(result.reason))
    else a.equal(result.reason,({down:503,redirect:302,bad:'invalid',large:'ERR_BAD_RESPONSE'})[mode])
  })
}
