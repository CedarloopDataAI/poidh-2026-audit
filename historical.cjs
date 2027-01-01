// Read-only contract observations. No keys, transaction construction or third-party metadata.
'use strict'
const assert=require('node:assert/strict'), fs=require('node:fs')
const {encodeFunctionData:encode,decodeFunctionResult:decode,multicall3Abi:multi}=require('viem')
const [chain,url,mode='head']=process.argv.slice(2),cfg=require('./chains.json')[chain]
assert(cfg && url?.startsWith('https://') && ['head','full'].includes(mode))
const c=cfg.core.address,n=cfg.nft.address,mc='0xca11bde05977b3631167028862be2a173976ca11'
const abis={[c]:require('./abi'+chain+'.abi.json'),[n]:require('./nft'+chain+'.abi.json'),[mc]:multi}
const tag=k=>'0x'+k.toString(16), cut=tag(cfg.cutoff)
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const json=d=>JSON.stringify(d,(k,v)=>typeof v==='bigint'?v.toString():v)
async function rpc(method,params=[]){
  for(const wait of [0,3000,11000]){
    await sleep(wait)
    let r
    try {
      r=await fetch(url,{redirect:'error',method:'POST',signal:AbortSignal.timeout(43000),
        headers:{'content-type':'application/json'},body:json({jsonrpc:'2.0',method,params,id:1})})
    }catch(e){if(wait===11000)throw e;continue}
    if([502,503,504].includes(r.status))continue
    if(!r.ok)throw Error('RPC HTTP '+r.status)
    const v=await r.json()
    if(v.error)throw Error(v.error.message.slice(0,190))
    assert.notEqual(v.result,undefined)
    return v.result
  }
  throw Error('Archive unavailable')
}
const spec=([to,functionName,...args])=>({abi:abis[to],functionName,args})
async function atBlock(calls,header){
  const batch=[[mc,'getCurrentBlockTimestamp'],...calls]
  const inputs=batch.map(q=>({target:q[0],allowFailure:false,callData:encode(spec(q))}))
  const outer={abi:multi,functionName:'aggregate3'}
  const data=await rpc('eth_call',[{to:mc,data:encode({...outer,args:[inputs]})},cut])
  const res=decode({...outer,data})
  assert.equal(res.length,batch.length)
  const vals=res.map(({success,returnData},i)=>{
    assert(success)
    return decode({...spec(batch[i]),data:returnData})
  })
  assert.equal(Number(vals.shift()),header.timestamp,'eth_call time must match pinned block')
  return vals
}
async function snapshot(){
  assert.equal(+await rpc('eth_chainId'),+chain)
  const head=await rpc('eth_getBlockByNumber',[cut,false])
  const header={chainId:+chain,block:+head.number,hash:head.hash,timestamp:+head.timestamp,utc:new Date(+head.timestamp*1000).toISOString()}
  assert.equal(header.block,cfg.cutoff)
  assert(header.timestamp<=1798804799 && /^0x[0-9a-f]{64}$/i.test(header.hash))
  const after=await rpc('eth_getBlockByNumber',[tag(cfg.cutoff+1),false])
  assert(after.parentHash===header.hash)
  header.nextTimestamp=+after.timestamp
  for(const [addr,first] of [[c,cfg.core.block],[n,cfg.nft.block]]){
    assert.equal(await rpc('eth_getCode',[addr,tag(first-1)]),'0x')
    assert((await rpc('eth_getCode',[addr,tag(first)])).length>10)
  }
  const [bc,bl,cc,pointer,escrow,firstOwner,firstBounty,parts]=await atBlock([
    [c,'bountyCounter'],[c,'getBountiesLength'],[c,'claimCounter'],[c,'poidhNft'],
    [n,'balanceOf',c],[n,'ownerOf',1n],[c,'bounties',0n],[c,'getParticipants',0n]],header)
  assert.equal(pointer.toLowerCase(),n)
  assert.equal(bc,bl)
  const state={header,bountyCounter:bc,claimCounter:cc,nft:pointer,escrow}
  console.log(chain,json(state),firstOwner,json([firstBounty[0],firstBounty[4],firstBounty[5],firstBounty[7],parts[0].length]))
  if(mode==='head')return
  const dir='cache-'+chain
  fs.mkdirSync(dir,{recursive:true})
  const readSeries=async(label,ids,fn,project,width)=>{
    const all=[]
    for(let i=0;i<ids.length;i+=width){
      const page=ids.slice(i,i+width)
      const key=dir+'/'+label+'-'+page.at(0)+'-'+page.at(-1)+'.json'
      let doc
      if(fs.existsSync(key))doc=JSON.parse(fs.readFileSync(key))
      else{
        await sleep(850)
        const observed=await atBlock(page.map(fn),header)
        doc={hash:header.hash,rows:observed.map((v,j)=>project(page[j],v))}
        fs.writeFileSync(key+'.part',json(doc)+'\n');fs.renameSync(key+'.part',key)
      }
      assert.equal(doc.hash,header.hash)
      assert.equal(doc.rows.length,page.length)
      all.push(...doc.rows)
    }
    console.log(chain,label,all.length)
    return all
  }
  const b=Array.from({length:Number(bc)},(_,i)=>i)
  const t=Array.from({length:Number(cc)-1},(_,i)=>1+i)
  state.bounties=await readSeries('bounties',b,i=>[c,'bounties',BigInt(i)],
    (id,[idx,issuer,,,amount,claimer,createdAt,claimId])=>[id,idx,issuer.toLowerCase(),amount,claimer.toLowerCase(),createdAt,claimId],25)
  state.participants=await readSeries('parts',b,i=>[c,'getParticipants',BigInt(i)],(id,[addresses,amounts])=>{
    assert.equal(addresses.length,amounts.length)
    return [id,addresses.map((a,i)=>[a.toLowerCase(),amounts[i]])]
  },42)
  state.owners=await readSeries('owners',t,i=>[n,'ownerOf',BigInt(i)],(id,wallet)=>[id,wallet.toLowerCase()],100)
  const holders=[...new Set(state.owners.map(x=>x[1]))].sort()
  state.balances=await readSeries('balance',holders,a=>[n,'balanceOf',a],(a,amount)=>[a,amount],100)
  const winners=state.bounties.map(b=>Number(b[6])).filter(i=>i>0).sort((a,b)=>a-b)
  state.winners=await readSeries('winning',winners,i=>[c,'claims',BigInt(i)],
    (id,[idx,issuer,bountyId,bountyIssuer,,,,accepted])=>[id,idx,issuer.toLowerCase(),bountyId,bountyIssuer.toLowerCase(),accepted],21)
  const end=await rpc('eth_getBlockByNumber',[cut,false])
  assert.equal(end.hash,header.hash)
  fs.writeFileSync('historical-'+chain+'.json',json(state)+'\n')
}
snapshot().catch(err=>{console.error(String(err).slice(0,245));process.exitCode=1})

