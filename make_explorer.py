"""Create an offline copy with exact amounts and a wallet-to-bounty index."""
from collections import defaultdict
from pathlib import Path
import json
import check
def render(reports, csv_text, ledger, path):
    document=Path('explorer.template.html').read_text()
    report=json.dumps(dict(summary=reports,csv=csv_text,ledger=ledger),separators=(',',':'))
    assert document.count('__REPORT__')==1 and '<' not in report
    Path(path).write_text(document.replace('__REPORT__',report))
def index(chain):
    accounts=defaultdict(list)
    for award in check.read(f'audit-{chain}.json')['completed']:
        accounts[award['winner']].append(['W',award['id'],award['grossWei']])
        for address,wei in award['byWalletWei'].items():
            accounts[address].append(['P',award['id'],wei])
    cfg=check.read('chains.json')[str(chain)]
    for token,address in check.read(f'historical-{chain}.json')['owners']:
        if address not in (cfg['core']['address'],cfg['nft']['address'],check.MARKET):
            accounts[address].append(['N',token])
    return accounts
if __name__=='__main__':
    check.validate()
    render(check.read('summary.json'),Path('wallets.csv').read_text(),[index(k)for k in (1,42161,8453)],'explore.html')

