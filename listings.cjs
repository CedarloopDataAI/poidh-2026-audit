// Reproduce listing custody at the same three historic blocks. Public calls only.
// getListing and listings are cross-checked independently of ownerOf and transfers.
'use strict'
const {createPublicClient,http,parseAbi}=require('viem')
const fs=require('node:fs'),assert=require('node:assert/strict')
const chains=require('./chains.json')
const address="0x982fdb7ff3d14a9196f1db143ae505715e1f9c61"
const abi=parseAbi([
  'function collections() view returns (address, address, address)',
  'function getListing(address collection,uint256 tokenId) view returns (uint256 id,address seller,uint96 price)',
  'function listings(uint256 id) view returns (address seller,uint96 price,address collection,uint48 slot,uint48 listedAt,uint256 tokenId)'
])
const lower=s=>s.toLowerCase()
async function verify(n,endpoint){
  assert(endpoint.startsWith('https://'))
  const c=createPublicClient({transport:http(endpoint,{timeout:20000,retryCount:1})})
  assert.equal(await c.getChainId(),n)
  const data=require('./historical-'+n+'.json'), blockNumber=BigInt(chains[n].cutoff)
  const header=await c.getBlock({blockNumber})
  assert.equal(header.hash,data.header.hash)
  assert.equal(Number(header.timestamp),1798804799)
  const call=(functionName,...args)=>c.readContract({address,abi,functionName,args,blockNumber})
  const collection=lower((await call('collections'))[2])
  assert.equal(collection,chains[n].nft.address)
  const items=[]
  for(const [tokenId,owner] of data.owners){
    if(owner!==address)continue
    const [id,seller,price]=await call('getListing',collection,BigInt(tokenId))
    const [who,cost,nft,slot,at,token]=await call('listings',id)
    assert(seller===who && price===cost && price>0n && at>0 && at<=1798804799)
    assert.equal(collection,lower(nft));assert.equal(BigInt(tokenId),token)
    items.push({tokenId,id:String(id),seller:lower(seller),priceWei:String(price),listedAt:Number(at)})
  }
  return {chainId:n,block:chains[n].cutoff,hash:header.hash,market:address,collection,items}
}
async function run(){
  assert.equal(process.argv.length,5,'Pass one public archive URL per chain in order Ethereum, Arbitrum, Base')
  const data=await Promise.all([1,42161,8453].map((n,i)=>verify(n,process.argv[i+2])))
  console.log(JSON.stringify(data,null,2))
}
run().catch(e=>{console.error(e.shortMessage||e.message);process.exitCode=1})

