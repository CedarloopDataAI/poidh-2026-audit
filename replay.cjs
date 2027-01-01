'use strict'
const assert=require('node:assert/strict'),fs=require('node:fs')
const {decodeEventLog,formatEther}=require('viem')
const data=require('./chains.json')
const chains=[1,42161,8453], zero='0x'+'0'.repeat(40)
const read=f=>JSON.parse(fs.readFileSync(f))
const write=(f,d)=>fs.writeFileSync(f,JSON.stringify(d,(k,v)=>typeof v==='bigint'?String(v):v,2)+'\n')
const addr=a=>{assert(/^0x[a-f0-9]{40}$/i.test(a));return a.toLowerCase()}
const add=(m,a,x)=>{assert(x!==0n && a!==zero);const next=(m.get(a)||0n)+x;assert(next>=0n);if(next>0n)m.set(a,next);else m.delete(a)}
const sum=m=>Array.from(m.values()).reduce((a,x)=>a+x,0n)
const ids=(m,count,start)=>{assert.equal(m.size,count);for(let i=0;i<count;i++)assert(m.has(i+start))}
function logs(chain){
  const cfg=data[chain],dir='rpc'+chain
  const files=fs.readdirSync(dir).filter(x=>/^\d+-\d+\.json$/.test(x)).map(x=>x.slice(0,-5).split('-').map(Number)).sort((a,b)=>a[0]-b[0])
  let next=Math.min(cfg.nft.block,cfg.core.block),all=[]
  for(const [left,right] of files){
    assert.equal(left,next,'overlap or gap at '+next);assert(right>=left&&right<=cfg.cutoff)
    const batch=read(dir+'/'+left+'-'+right+'.json')
    assert(Array.isArray(batch)&&batch.length<1000)
    for(const e of batch){
      assert(+e.blockNumber>=left&&+e.blockNumber<=right&&!e.removed)
      assert(/^0x[0-9a-f]{64}$/i.test(e.transactionHash)&&/^0x[0-9a-f]{64}$/i.test(e.blockHash))
      all.push(e)
    }
    next=right+1
  }
  assert.equal(next,cfg.cutoff+1,'incomplete range for '+chain)
  all.sort((a,b)=>a.blockNumber-b.blockNumber||a.transactionIndex-b.transactionIndex||a.logIndex-b.logIndex)
  const blocks=new Map(),seen=new Set()
  for(const e of all){
    const id=+e.blockNumber+'-'+(+e.logIndex)
    assert(!seen.has(id),'duplicate log');seen.add(id)
    if(!blocks.has(+e.blockNumber))blocks.set(+e.blockNumber,e.blockHash)
    assert.equal(e.blockHash,blocks.get(+e.blockNumber))
  }
  return all
}
// Keep event order, log IDs and all relevant typed arguments. Drop prose and URLs.
function loadEvents(chain,abis){
  const file='events-'+chain+'.json.gz'
  const z=require('node:zlib')
  const {createHash}=require('node:crypto')
  let items
  if(process.argv.includes('--collect')){
    items=logs(chain).map(e=>{
      const address=addr(e.address)
      assert(abis[address])
      const {eventName:name,args:a}=decodeEventLog({abi:abis[address],topics:e.topics,data:e.data,strict:true})
      const inputs=abis[address].find(x=>x.type==='event'&&x.name===name).inputs
      const args={}
      for(const i of inputs){
        if(i.type==='string')continue
        if(!i.name || a[i.name]==null){assert(!['ClaimCreated','Transfer','ClaimAccepted','BountyCreated','BountyCancelled','BountyJoined','RefundClaimed','WithdrawFromOpenBounty'].includes(name));continue}
        args[i.name]=typeof a[i.name]==='bigint'?a[i.name].toString():a[i.name]
      }
      const rawDigest=createHash('sha256').update(JSON.stringify([address,e.blockHash,e.transactionHash,+e.transactionIndex,+e.logIndex,e.topics,e.data])).digest('hex')
      return [address,+e.blockNumber,+e.transactionIndex,+e.logIndex,e.transactionHash,name,args,rawDigest]
    })
    fs.writeFileSync(file,z.gzipSync(JSON.stringify(items)+'\n',{level:9}))
  }else items=JSON.parse(z.gunzipSync(fs.readFileSync(file)))
  let prev=[0,-1,-1]
  return items.map(([address,blockNumber,index,pos,transactionHash,name,args,digest])=>{
    const cfg=data[chain]
    assert(blockNumber>=Math.min(cfg.nft.block,cfg.core.block)&&blockNumber<=cfg.cutoff)
    assert(blockNumber>prev[0]||blockNumber===prev[0]&&index>=prev[1]&&pos>prev[2])
    prev=[blockNumber,index,pos]
    assert(/^0x[a-f0-9]{64}$/i.test(transactionHash)&&/^[a-f0-9]{64}$/.test(digest))
    const schema=abis[address].find(x=>x.type==='event'&&x.name===name)
    for(const i of schema.inputs){
      if(Object.hasOwn(args,i.name)&&/^u?int/.test(i.type))args[i.name]=BigInt(args[i.name])
    }
    return {address,blockNumber,transactionHash,name,args}
  })
}
function replay(chain){
  const cfg=data[chain],core=cfg.core.address,nft=cfg.nft.address
  const abis={[core]:read('abi'+chain+'.abi.json'),[nft]:read('nft'+chain+'.abi.json')}
  const all=loadEvents(chain,abis),stats={},bounties=new Map(),claims=new Map(),mints=new Set(),owners=new Map()
  const paid=new Map(),earned=new Map(),held=new Map(),completed=[],transfers=[]
  let cancelled=0,burned=0
  for(const e of all){
    const address=addr(e.address)
    assert(address===core||address===nft)
    const {name:k,args:x}=e
    stats[k]=(stats[k]||0)+1
    const tx=e.transactionHash,block=+e.blockNumber
    if(address===nft){
      if(k!=='Transfer')continue
      const id=Number(x.tokenId),from=addr(x.from),to=addr(x.to)
      if(from===zero){
        assert(!mints.has(id)&&to!==zero)
        mints.add(id)
      }else{
        assert.equal(owners.get(id),from)
        transfers.push({id,block,tx,from,to})
      }
      if(to===zero){burned++;owners.delete(id)}else owners.set(id,to)
      continue
    }
    if(k==='BountyCreated'){
      const id=Number(x.id),issuer=addr(x.issuer)
      assert(!bounties.has(id)&&x.amount>0n&&issuer!==zero)
      bounties.set(id,{id,issuer,at:x.createdAt,open:x.isOpenBounty,start:tx,funds:new Map([[issuer,x.amount]]),status:'live'})
    }
    const id=Number(x.bountyId),b=bounties.get(id)
    if(k==='ClaimCreated'){
      assert(b&&b.issuer===addr(x.bountyIssuer)&&!claims.has(Number(x.id)))
      claims.set(Number(x.id),{bountyId:id,issuer:addr(x.issuer)})
    }
    if(k==='BountyJoined'||k==='WithdrawFromOpenBounty'){
      assert(b.open&&b.status==='live')
      add(b.funds,addr(x.participant),k==='BountyJoined'?x.amount:-x.amount)
      assert.equal(sum(b.funds),x.latestBountyBalance??x.latestBountyAmount)
    }
    if(k==='BountyCancelled'){
      assert(b.status==='live'&&addr(x.issuer)===b.issuer)
      assert.equal(b.funds.get(b.issuer),x.issuerRefund)
      add(b.funds,b.issuer,-x.issuerRefund)
      b.status='cancelled';cancelled++
    }
    if(k==='RefundClaimed'){
      assert.equal(b.status,'cancelled')
      add(b.funds,addr(x.participant),-x.amount)
    }
    if(k==='ClaimAccepted'){
      const winner=addr(x.claimIssuer),claim=Number(x.claimId),gross=x.bountyAmount
      assert.equal(b.status,'live')
      assert.equal(addr(x.bountyIssuer),b.issuer)
      assert.deepEqual(claims.get(claim),{bountyId:id,issuer:winner})
      assert.equal(gross,x.payout+x.fee)
      assert.equal(sum(b.funds),gross,'unbalanced contributions on '+chain+'/'+id)
      for(const [a,wei]of b.funds)add(paid,a,wei)
      add(earned,winner,gross)
      b.status='paid';b.claim=claim;b.winner=winner
      completed.push({id,open:b.open,issuedBy:b.issuer,createdTx:b.start,acceptedBlock:block,acceptedTx:tx,claim,winner,grossWei:gross,feeWei:x.fee,byWalletWei:Object.fromEntries(b.funds)})
    }
  }
  // The contract counts the next claim ID, starting at one. Bounty IDs start at zero.
  const h=read('historical-'+chain+'.json')
  assert.equal(h.header.chainId,chain);assert.equal(h.header.block,cfg.cutoff)
  assert(h.header.timestamp<=1798804799&&h.header.nextTimestamp>1798804799)
  assert.equal(addr(h.nft),nft)
  ids(bounties,+h.bountyCounter,0);ids(claims,+h.claimCounter-1,1);ids(mints,claims.size,1)
  assert.equal(h.bounties.length,bounties.size)
  assert.equal(h.participants.length,bounties.size)
  for(const b of bounties.values()){
    const [id,idx,issuer,amount,claimer,createdAt,claimId]=h.bounties[b.id]
    assert.deepEqual([id,+idx,issuer,BigInt(createdAt),+claimId],[b.id,b.id,b.issuer,b.at,b.claim||0])
    assert.equal(BigInt(amount),b.status==='paid'?0n:sum(b.funds))
    if(b.status==='paid')assert.equal(claimer,b.winner)
    if(b.status==='cancelled')assert.equal(claimer,b.issuer)
    {
      const [i,parts]=h.participants[b.id]
      assert.equal(i,b.id)
      const map=new Map()
      for(const [a,value]of parts)if(BigInt(value)>0n)add(map,addr(a),BigInt(value))
      if(b.open)assert.deepEqual(b.funds,map,'participant state '+chain+'/'+b.id)
      else assert(!map.size&&(b.status==='cancelled'?b.funds.size===0:(b.funds.size===1&&b.funds.has(b.issuer))))
    }
  }
  assert.equal(h.winners.length,completed.length)
  const expected=new Map(completed.map(row=>[row.claim,row]))
  for(const [id,idx,issuer,bid,bi,accepted]of h.winners){
    const a=expected.get(id)
    assert(a&&accepted&&+idx===id&&issuer===a.winner&&+bid===a.id&&bi===a.issuedBy)
    expected.delete(id)
  }
  assert(!expected.size)
  assert.deepEqual(owners,new Map(h.owners))
  const balances=new Map()
  for(const wallet of owners.values())add(balances,wallet,1n)
  assert.deepEqual(balances,new Map(h.balances.map(([k,v])=>[k,BigInt(v)])))
  assert.equal(balances.get(core),BigInt(h.escrow))
  const market='0x982fdb7ff3d14a9196f1db143ae505715e1f9c61'
  const listings=read('listings.json').find(x=>x.chainId===+chain)
  assert.equal(listings.market,market)
  assert.equal(listings.collection,nft)
  assert.equal(listings.hash,h.header.hash)
  assert.equal(listings.block,cfg.cutoff)
  const inMarket=[...owners.entries()].filter(([_,a])=>a===market).map(([id])=>id).sort((a,b)=>a-b)
  assert.deepEqual(inMarket,listings.items.map(x=>x.tokenId).sort((a,b)=>a-b))
  const marketNFTs=inMarket.length
  let escrow=0
  for(const [a,count]of balances){
    if(a===core||a===nft||a===market)escrow+=Number(count)
    else held.set(a,count)
  }
  assert.equal(escrow+Number(sum(held))+burned,mints.size)
  assert.equal(sum(paid),sum(earned))
  const wallets=new Set([...paid.keys(),...earned.keys(),...held.keys()])
  const summary={chain:cfg.label,...h.header,logs:all.length,created:bounties.size,completed:completed.length,cancelled,live:bounties.size-completed.length-cancelled,
    paidWei:sum(paid),earnedWei:sum(earned),paidETH:formatEther(sum(paid)),earnedETH:formatEther(sum(earned)),minted:mints.size,
    userNFTs:Number(sum(held)),marketNFTs,escrow,burned,wallets:wallets.size,nonMintTransfers:transfers.length,openCompleted:completed.filter(a=>a.open).length}
  console.log(summary.chain,summary.created,summary.completed,summary.cancelled,summary.paidETH,summary.userNFTs,summary.escrow,summary.wallets)
  write('audit-'+chain+'.json',{summary,eventCounts:stats,protocolBalances:{[core]:balances.get(core)||0n,[nft]:balances.get(nft)||0n,[market]:balances.get(market)||0n},
    cancelledWithUnclaimedRefunds:[...bounties.values()].filter(b=>b.status==='cancelled'&&b.funds.size>0).map(b=>({id:b.id,refundsOutstandingWei:sum(b.funds)})),
    completed:completed.sort((a,b)=>a.id-b.id),transfers})
  return {summary,paid,earned,held,wallets}
}
function merge(rows){
  const wallets=[...new Set(rows.flatMap(d=>[...d.wallets]))].sort()
  const fields=['paid','earned','held'],header=['wallet_address']
  for(const s of ['eth_paid','eth_earned','nfts_held'])for(const c of ['mainnet','arbitrum','base','total'])header.push(s+'_'+c)
  const lines=[header.join(',')]
  for(const wallet of wallets){
    const values=[wallet]
    for(const f of fields){
      const v=rows.map(r=>r[f].get(wallet)||0n)
      v.push(v.reduce((a,b)=>a+b,0n));values.push(...v.map(x=>f==='held'?String(x):formatEther(x)))
    }
    assert.equal(values.length,13)
    lines.push(values.join(','))
  }
  const combined={chain:'combined',wallets:wallets.length}
  for(const k of ['logs','created','completed','cancelled','live','paidWei','earnedWei','minted','userNFTs','marketNFTs','escrow','burned','nonMintTransfers','openCompleted'])
    combined[k]=rows.reduce((a,b)=>a+b.summary[k],k.endsWith('Wei')?0n:0)
  assert.equal(combined.paidWei,combined.earnedWei)
  combined.paidETH=formatEther(combined.paidWei);combined.earnedETH=formatEther(combined.earnedWei)
  write('summary.json',[...rows.map(x=>x.summary),combined])
  fs.writeFileSync('wallets.csv',lines.join('\n')+'\n');console.log(combined)
}
if(require.main===module){
  const subset=process.argv.slice(2).filter(x=>x!=='--collect')
  if(subset.length)subset.map(Number).forEach(replay)
  else merge(chains.map(replay))
}
module.exports={logs,replay,merge}

