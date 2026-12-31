# Map request benchmarks

These scripts compare [the original server and UI](https://github.com/IT-Kotyara/KordMap/commit/04d31af66424382351044954a1ceb76fb342be48) with the working tree. Run from a checkout containing that commit, using Node 24.19.0 on Linux.

```sh
npm ci
npm test
node bench/load.js

# Optional browser comparison. Keep Playwright out of the production dependencies.
npm install --no-save --package-lock=false playwright@1.66.1
npx playwright install chromium --only-shell
node bench/browser.js 5
```

Each server runs in a child process on a temporary loopback port. The harness replaces only the Express listen arguments. It shares assets and dependencies, writes temporary data, then removes it. No production endpoint or user files are used.

## Workload

The synthetic UNTAR season has 12 maps with 24 points each. Each point embeds its map's WebP thumbnail as a data URL in place of a user screenshot. The files total 45,378,574 bytes. The customs map (таможня) also has 24 pending submissions. The images repeat within each map, and there is no proxy compression. Real results depend on image sizes, storage, network capacity, compression and cache hits.

- **Browser** uses a fresh 1440 × 900 Chromium context per visit with 40 ms simulated latency, 50 Mbps down and 10 Mbps up. Timing starts after the landing page settles. The script waits for all 12 counts, then all card backgrounds and icons, then opens таможня, waits for 24 markers and opens the first reference. It reports elapsed milliseconds per stage. `cardsReady` includes the count wait. Resource Timing totals cover only API traffic. `bytes` is encoded body size even on cache hits, while `transferred` includes Chromium's estimated header bytes. The first patched visit also checks lightbox display and editor login and save after a visitor view.
- **Selector load** measures one cold selector followed by 15 rounds of eight concurrent selectors over loopback. Each client uses up to six keep-alive connections. Completion includes draining all 12 original JSON responses or the single new preview. The client skips JSON parsing and uses no HTTP cache. Each round waits for all eight clients.
- **Edits** performs 120 sequential PUTs moving a submission, scheduling one health check and one season-list request 2 ms into each update. This tests whether a large file rewrite stalls unrelated traffic. Both load tests use nearest-rank percentiles. The p99 of 120 samples is especially sensitive to machine noise.

## Example run

Linux, Intel Core i5-12400F, temporary data on tmpfs, Node 24.19.0, Chromium 161.0.8219.4. This run measures the synthetic workload above. Production traffic and storage latency were unavailable.

![Browser journey and loopback latency percentiles](results.svg)

| Browser stage | Original median (ms) | Patched median (ms) |
| --- | ---: | ---: |
| All counts visible | 7,639 | 76 |
| Cards ready, including counts | 7,711 | 406 |
| Open map to 24 markers | 169 | 130 |
| Open first photo | 8 | 82 |
| Total through first photo | 7,888 | 606 |

The totals are medians of the sum of the three stages per visit. Individual totals were 7,888 / 7,886 / 7,885 / 7,894 / 7,895 ms originally and 597 / 635 / 629 / 605 / 606 ms after the patch. The server index starts cold on the first visit per version. The first patched count wait was 185 ms.

The selector's API response bodies shrank from 12 requests totaling 45,378,574 bytes to one 1,681-byte response. On map open Chromium revalidated the original document and reused its body. The new flow transferred 6,953 bytes of markers and later 124,516 bytes for the first image. Across the three stages, Chromium reported 45,382,474 vs 134,050 API transfer bytes including estimated headers. Static assets are excluded from these byte counts and included in browser timings.

| Loopback task (120 samples each) | Original p50 / p95 / p99 (ms) | Patched p50 / p95 / p99 (ms) |
| --- | ---: | ---: |
| Warm selector | 182.69 / 251.12 / 258.18 | 1.61 / 2.61 / 4.66 |
| Submission move | 20.81 / 22.48 / 25.37 | 21.85 / 23.21 / 24.27 |
| Health check during move | 18.93 / 21.37 / 39.02 | 0.44 / 0.69 / 0.93 |
| Season list during move | 18.95 / 21.40 / 38.96 | 0.56 / 0.77 / 2.03 |

The first selector over unrestricted loopback took **48.62 ms originally and 165.37 ms after the patch**. That single cold sample includes building the index. The worker still rewrites the submission file, so edits cost roughly the same and can queue behind other storage work. Unrelated requests can now finish during a rewrite. The first photo also costs an extra request because the visitor no longer downloads every reference up front.
