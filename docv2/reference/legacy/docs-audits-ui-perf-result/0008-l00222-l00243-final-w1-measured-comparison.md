### Final W1 measured comparison

All four affected scenarios have 3 alternating controls and 3 after runs, using the unchanged accepted harness and pinned files. Exact medians/min/max and links: `w1-summary-final.json`.

| Metric | Control median (min–max) | After median (min–max) | n/variant |
| --- | --- | --- | --- |
| Page encoded bytes / 60 s | 12039255.000 (12039255.000–12039255.000) | 20042.000 (20042.000–20043.000) | 3 / 3 |
| Page response ms | 17.398 (8.528–560.172) | 9.737 (4.262–552.440) | 180 / 180 |
| Bridge-containing commits/s | 1.200 (1.200–1.200) | 0.200 (0.200–0.200) | 3 / 3 |
| All commits/s | 1.433 (1.433–1.433) | 0.383 (0.383–0.433) | 3 / 3 |
| Cold first row ms | 889.600 (852.400–910.400) | 1003.200 (951.500–1067.200) | 3 / 3 |
| External append ms | 963.157 (953.206–970.725) | 963.781 (952.180–964.399) | 3 / 3 |
| Warm switch first row ms | 23.050 (16.500–64.300) | 24.700 (13.200–72.400) | 12 / 12 |

All final after idle page responses were 304 with revision-only timing; byte reduction exceeds 99%. 304 median is below the control 200 median. Page-owned unchanged refresh dispatches/publications are zero, proven by mounted consumers; the actual scenario bridge-containing count is an upper bound including parent renders, reported separately from total commits. It must not be described as all-app ≤0.2/s.

Cold first row after median is 1003.2 ms versus the paired control 889.6 ms: +113.6 ms (+12.8%), with non-overlapping ranges. This is a real regression and W1 is not accepted. The supervisor's 06:25 clarification makes paired controls authoritative for every workstream; baseline-final does not excuse it.

External append after median 963.8 ms (952.2–964.4), accepted baseline 953.2 ms; ≤1.5 s and ≤baseline+100 ms. All after source paths were verified owned fixtures before append. Running stream/tail isolation, activity focus/dots, send/navigation, stale cursor and backfill behavior pass the mounted renderer; unchanged approval/subscriber/catalog readers are verified in their owning next workstreams rather than claimed optimized here.

Maintained docs: INTERFACES page ETag/304, CODEBASE_MAP helpers/verifiers, DEVELOPMENT bench/proof commands. End detector output: `w1-detect-changes-final.txt`; whole-tree scope includes earlier cleanup and installer changes. No branch, commit, push, tag or worktree operation; protected files unchanged. No started servers remain.

