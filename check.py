"""Second implementation. No Node, RPC, or Python packages required.
Run without -O. Read the stored archive results and acceptances, reconstruct rows
from the participant tables, and audit the bytes intended for spreadsheets.
"""
import csv, gzip, json, re, sys
from collections import Counter
from pathlib import Path
if not __debug__:
    raise RuntimeError("Assertions are required")
MARKET='0x982fdb7ff3d14a9196f1db143ae505715e1f9c61'
def read(name):
    return json.loads(Path(name).read_bytes())
def amount(text):
    match=re.fullmatch(r'(0|[1-9][0-9]*)(?:\.([0-9]{1,18}))?',text)
    assert match, text
    return int(match[1])*10**18+int((match[2] or '').ljust(18,'0'))
def money(wei):
    whole,cents=divmod(wei,10**18)
    return (str(whole)+'.'+str(cents).zfill(18)).rstrip('0').rstrip('.')
def state(chain,stats=None):
    h=read(f'historical-{chain}.json')
    cfg=read('chains.json')[str(chain)]
    core=cfg['core']['address']
    nft=cfg['nft']['address']
    assert h['header']['block']==cfg['cutoff'] and h['header']['timestamp']==1798804799<h['header']['nextTimestamp']
    assert h['header']['chainId']==int(chain)
    with gzip.open(f'events-{chain}.json.gz','rt') as fp:
        journal=json.load(fp)
    accepted={};seen=set();bounties={};by_claim={}
    for address,block,txi,logi,tx,name,args,digest in journal:
        assert address in (core,nft) and min(cfg['nft']['block'],cfg['core']['block'])<=block<=cfg['cutoff']
        assert (block,logi) not in seen
        seen.add((block,logi))
        if name=='ClaimAccepted':
            key=int(args['bountyId'])
            assert key not in accepted and address==core
            accepted[key]=args
        elif name=='BountyCreated':
            bounties[int(args['id'])]=args
        elif name=='ClaimCreated':
            by_claim[int(args['id'])]=args
    assert set(bounties)==set(range(int(h['bountyCounter'])))
    assert set(by_claim)==set(range(1,int(h['claimCounter'])))
    assert len(accepted)==len(h['winners'])==sum(1 for b in h['bounties'] if int(b[-1]))
    contributions=Counter()
    wins=Counter()
    for ix,arg in accepted.items():
        gross=int(arg['bountyAmount'])
        assert gross==int(arg['fee'])+int(arg['payout'])
        c=bounties[ix]
        claim_id=int(arg['claimId'])
        bounty=h['bounties'][ix]
        assert int(bounty[1])==ix and bounty[2]==c['issuer'].lower()
        assert int(bounty[-1])==claim_id and bounty[4]==arg['claimIssuer'].lower()==by_claim[claim_id]['issuer'].lower()
        wins[bounty[4]]+=gross
        idx,parts=h['participants'][ix]
        assert idx==ix
        if c['isOpenBounty']:
            assert parts and sum(int(x) for _,x in parts)==gross
            for wallet,x in parts:
                if int(x):contributions[wallet]+=int(x)
        else:
            assert not parts and int(c['amount'])==gross
            contributions[bounty[2]]+=gross
    assert sum(wins.values())==sum(contributions.values())
    balances=Counter({a:int(v) for a,v in h['balances']})
    assert balances==Counter(owner for token,owner in h['owners'])
    rows=read('listings.json')
    assert [x['chainId'] for x in rows]==[1,42161,8453]
    listing,=[r for r in rows if r['chainId']==int(chain)]
    assert listing['market']==MARKET and listing['collection']==nft
    assert listing['hash']==h['header']['hash'] and listing['block']==cfg['cutoff']
    inventory=sorted(i for i,a in h['owners'] if a==MARKET)
    assert inventory==sorted(r['tokenId'] for r in listing['items'])
    assert len(set(r['id'] for r in listing['items']))==len(inventory)
    for item in listing['items']:
        assert 0<int(item['priceWei'])<2**96 and int(item['seller'],16)>0
        assert 0<item['listedAt']<=h['header']['timestamp']
    market=balances.pop(MARKET,0)
    assert market==len(inventory)
    escrow=balances.pop(core,0)+balances.pop(nft,0)+market
    assert sum(balances.values())+escrow==int(h['claimCounter'])-1
    assert int(h['escrow'])==Counter(dict((a,int(v)) for a,v in h['balances']))[core]
    if stats is not None:
        stats.append(dict(chain=cfg['label'],**h['header'],created=len(bounties),completed=len(accepted),
                          logs=len(journal),minted=len(by_claim),marketNFTs=market,escrow=escrow,burned=0,
                          wallets=len(set(contributions)|set(wins)|set(balances))))
    return contributions,wins,balances
def validate():
    registry=read('chains.json')
    names=[registry[str(c)]['label'] for c in [1,42161,8453]]
    header=['wallet_address']+[m+'_'+c for m in ['eth_paid','eth_earned','nfts_held'] for c in names+['total']]
    expected=[]
    columns=list(zip(*(state(c,expected)for c in [1,42161,8453])))
    addresses=sorted({a for group in columns for col in group for a in col})
    totals=[0]*12
    with open('wallets.csv',newline='')as fp:
        lines=csv.reader(fp)
        assert next(lines)==header
        for address,row in zip(addresses,lines,strict=True):
            assert re.fullmatch('0x[a-f0-9]{40}',address) and row[0]==address and len(row)==len(header)
            nums=[]
            for group in columns:
                v=[col[address]for col in group]
                nums.extend(v+[sum(v)])
            assert any(nums) and nums==list(map(amount,row[1:9]))+list(map(int,row[9:]))
            assert row[1:]==[money(x)for x in nums[:8]]+list(map(str,nums[8:]))
            totals=[x+y for x,y in zip(totals,nums)]
    summary=read('summary.json')
    assert len(summary)==4 and summary[-1]['wallets']==len(addresses)
    expected.append(dict(chain='combined',wallets=len(addresses),**{
        k:sum(x[k]for x in expected)for k in ('created','completed','logs','minted','marketNFTs','escrow','burned')}))
    for i,z in enumerate(summary):
        for key,value in expected[i].items():
            assert z[key]==value, (i,key)
        assert z['paidETH']==z['earnedETH']==money(totals[i])
        assert int(z['paidWei'])==totals[i]==totals[i+4]==int(z['earnedWei'])
        assert z['userNFTs']==totals[i+8] and z['userNFTs']+z['escrow']+z['burned']==z['minted']
        print(z['chain'],z['wallets'],'wallets,',money(totals[i]),'ETH on both sides,',z['userNFTs'],'NFTs outside escrow')
    print('Validated all',len(addresses)*12,'numeric cells.')
if __name__=='__main__':
    if len(sys.argv)==1:validate()
    else:
        for i in sys.argv[1:]:
            print(i,[sum(x.values())for x in state(int(i))])

