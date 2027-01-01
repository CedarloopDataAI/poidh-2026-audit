# poidh v3 wallet audit · 2026

[Download wallets.csv](https://raw.githubusercontent.com/CedarloopDataAI/poidh-2026-audit/main/wallets.csv) · [Download the offline explorer](https://raw.githubusercontent.com/CedarloopDataAI/poidh-2026-audit/main/explore.html) · [Exact totals and block hashes](summary.json) · [Bounty brief](https://poidh.xyz/base/bounty/1651)

**549 unique wallets** funded completed bounties, earned gross rewards or held NFTs outside protocol custody. Contributions and earnings each sum to **14.422428525498112523 ETH**. Each successful bounty balances individually. These are two views of the same money.

[![Gross ETH, unique wallets and NFT custody at the year-end blocks](snapshot.png)](snapshot.png)

## Results

The inclusive cutoff is 31 December 2026 23:59:59 UTC−12, equivalent to 1 January 2027 11:59:59 UTC (Unix 1798804799). The next block on each network has a later timestamp. The block numbers below are native to each network.

| Network | Block | Created | Completed | Gross ETH paid | Gross ETH earned | Minted | User-held | Escrow | Burned | Unique wallets |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Ethereum | 26757269 | 58 | 37 | 4.771183 | 4.771183 | 445 | 37 | 408 | 0 | 95 |
| Arbitrum | 538643417 | 172 | 125 | 3.038751 | 3.038751 | 786 | 125 | 661 | 0 | 115 |
| Base | 78072121 | 665 | 410 | 6.612494525498112523 | 6.612494525498112523 | 6519 | 410 | 6109 | 0 | 459 |
| Total | — | 895 | 572 | 14.422428525498112523 | 14.422428525498112523 | 7750 | 572 | 7178 | 0 | 549 |

We excluded 209 cancelled and 114 unfinished bounties. Among cancellations, 7 still had contributor refunds outstanding. For instance, Arbitrum bounty 139 still had 0.008 ETH. A positive residual balance does not establish a completion.

* Ethereum · [event extract](events-1.json.gz), [onchain reads](historical-1.json), [accepted transactions and splits](audit-1.json)
* Arbitrum · [event extract](events-42161.json.gz), [onchain reads](historical-42161.json), [accepted transactions and splits](audit-42161.json)
* Base · [event extract](events-8453.json.gz), [onchain reads](historical-8453.json), [accepted transactions and splits](audit-8453.json)

## How to check a row

Save [explore.html](https://raw.githubusercontent.com/CedarloopDataAI/poidh-2026-audit/main/explore.html) and open it locally in a browser. No network access or wallet connection is needed. Filter by chain and address, then select the address to list the bounty and token IDs behind each total. These are onchain IDs. For a funded bounty, find its ID under `completed` in the corresponding audit JSON. Compare `byWalletWei` with the acceptance amount and transaction. Gross credit occurs at acceptance, before the protocol fee, even if no withdrawal followed. The explorer embeds the original CSV.

For precision, import monetary fields as text. Opening a CSV directly in spreadsheet software can round long decimal values. Only the chart percentages are rounded. The CSV uses exact ETH strings, including plain 0, and integer NFT counts. Row keys are lowercase, including contract wallets. A wallet active on multiple networks counts once overall. A failed claim or a contribution that never funded a successful outcome does not qualify by itself.

## Independent checks

1. **Event replay.** From each pair's earliest deployment through the inclusive cutoff, query every range for both addresses. Verify contiguous coverage, sort by block, transaction and log index, and reject duplicate logs. Start each contributor map with the issuer deposit. Apply joins and exits to the named wallet, checking every updated balance. A cancellation or a refund earns no credit. At ClaimAccepted, match the exact wei sum to both the award and the net payout plus fee. Credit the winning claim issuer. Follow every ERC-721 Transfer in order, including resales, with prior-owner checks.
2. **Historical state.** Query each network at the explicit block tag. Read every bounty, participant list, winning claim, token owner and distinct holder balance. Verify block hash, timestamp inside each Multicall3 batch, NFT pointer, counters and escrow. The code checks contract absence immediately before deployment and presence at deployment. Arbitrum uses its own cutoff block for every read. No latest-state substitution. The claim counter starts at one and points to the next mint.
3. **Alternate accounting.** Python rebuilds the rows from archived participant balances for open bounties and original funding for solo bounties. It credits accepted awards to their onchain winners, counts NFT balances, and checks every numeric CSV cell including the totals. Tokens in either protocol contract on the relevant network remain separate. No burns occurred, so every minted token must answer ownerOf.

Run the second implementation offline with Python 3.10+ and the standard library. The second and third commands also replay the typed events and regenerate the chart page, respectively. Use Node 22+ with viem 2.57.4 installed locally for the middle command.

```sh
python3 check.py
node replay.cjs
python3 make_explorer.py
```

## Repeat from public RPCs

Use a fresh working copy. The commands below need Python requests and Node viem. Substitute a compatible archive URL when necessary. Read-only requests can take over an hour. The collector stores one checkpoint per completed range and can be rerun with the same width. Honor your provider's limits. Use a fresh working directory to change the provider, range width or target. Never supply a signing key.

```sh
npm install --no-save --ignore-scripts viem@2.57.4
python3 -m pip install requests
python3 collect.py 1 https://ethereum.public.blockpi.network/v1/rpc/public 5000 0.68
python3 collect.py 42161 https://arb1.arbitrum.io/rpc 100000 0.55
python3 collect.py 8453 https://base.gateway.tenderly.co 10000 0.65
node historical.cjs 1 https://mainnet.gateway.tenderly.co full
node historical.cjs 42161 https://arbitrum-one.public.blastapi.io full
node historical.cjs 8453 https://base-mainnet.public.blastapi.io full
node replay.cjs --collect
python3 check.py
python3 make_explorer.py
sha256sum wallets.csv
```

Expected CSV SHA-256 is `3afafe75c8391652be5e31e461e502a609aa079095bb93e866da801209887345`. The working data covers 28,013 logs. The compressed JSON tuples contain emitting address, block number, transaction index, log index, transaction hash, decoded event name, typed arguments excluding text, and the SHA-256 digest of the original log fields as serialized in replay.cjs. These files omit free-form text and URLs. The scripts verify the requested balances, not the truth of claims or the identities behind wallets. Public RPCs may prune history, limit ranges or return errors. All Base log ranges were obtained or confirmed against Tenderly. The first 56 ranges matched a second public collection field for field. The published commands can refetch the whole interval. Results depend on RPC accuracy and are cross-checked rather than proven with a local full node.

[Contracts and deployment blocks](chains.json) follow verified deployment metadata and ABIs from [Sourcify](https://sourcify.dev). Retrieve each pair with `https://sourcify.dev/server/v2/contract/CHAIN_ID/ADDRESS?fields=abi,deployment`. The public brief identifies the six contracts. No earlier protocol versions are included.

Independent analysis by Cedarloop Data AI. OpenAI Codex produced the code, checks, chart and write-up. No affiliation with poidh.
