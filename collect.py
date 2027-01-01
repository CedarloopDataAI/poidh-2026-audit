"""Read-only JSON-RPC collector, with block-range and chain checks, local restart points."""
import json,sys,requests,time,re
from pathlib import Path
registry=json.loads(Path("chains.json").read_text())
ch={int(k):(v['label'],v['cutoff'],v['core']['address'],v['nft']['address']) for k,v in registry.items()}
def first(net):
    d=registry[str(net)]
    return min(d['core']['block'],d['nft']['block'])
def request(client,url,method,params):
    for pause in (0,2,5,14):
        time.sleep(pause)
        try:
            res=client.post(url,json={'jsonrpc':'2.0','method':method,'params':params,'id':1},timeout=47,allow_redirects=False)
            if res.status_code in (502,503,504):continue
            res.raise_for_status()
            body=res.json()
            if 'error' in body:raise ValueError(str(body['error'])[:181])
            return body['result']
        except (requests.Timeout,requests.ConnectionError):
            if pause==14:raise
    raise RuntimeError('No RPC result')
def run(net,url,size,period):
    assert url.startswith('https://') and period>=0.2 and size>0
    name,stop,core,nft=ch[net]
    cli=requests.Session()
    assert int(request(cli,url,'eth_chainId',[]),16)==net
    dest=Path('rpc'+str(net));dest.mkdir(exist_ok=True)
    lo=first(net);c=0
    assert all(re.fullmatch(r'[0-9]+-[0-9]+[.]json',f.name) and (int(f.stem.split('-')[0])-lo)%size==0 and int(f.stem.split('-')[1])==min(stop,int(f.stem.split('-')[0])+size-1) for f in dest.glob('*.json')), 'Use an empty directory to change the block range width'
    for i,left in enumerate(range(lo,stop+1,size)):
        right=min(left+size-1,stop)
        path=dest/f"{left}-{right}.json"
        if path.exists():
            ls=json.loads(path.read_bytes())
        else:
            t=time.monotonic()
            ls=request(cli,url,'eth_getLogs',[dict(fromBlock=hex(left),toBlock=hex(right),address=[core,nft])])
            assert type(ls)==list and len(ls)<1000
            assert all(not l.get('removed') and l['address'].lower()in (core,nft)and left<=int(l['blockNumber'],16)<=right for l in ls)
            path.with_suffix('.part').write_text(json.dumps(ls,separators=(',',':'))+'\n')
            path.with_suffix('.part').rename(path)
            time.sleep(max(.05,period-(time.monotonic()-t)))
        c+=len(ls)
        if i%100==0 or right==stop:print(net,i,left,right,c,flush=True)
if __name__=="__main__":run(int(sys.argv[1]),sys.argv[2],int(sys.argv[3]),float(sys.argv[4]))
