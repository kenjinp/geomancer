# Plate simulation performance and reproducibility

Measurements taken on 11 December 2026 on the uncommitted `feat/plate-sim` checkout at `9c4708a`. The baseline is the working tree with the cumulative architecture patch and its existing fixes, saved before the optimizations in this comparison. The same checkout's maps, parameters, Work build and Three r186 were used throughout.

## Running the checks

From the Geomancer repository root, with the linked sibling checkout available, run

```sh
pnpm --dir ../hello-terrain/packages/work run build
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test
pnpm fmt:check
cd packages/sim
node scripts/headless.mjs --wsl
node scripts/headless.mjs --wsl --desktop
node scripts/headless.mjs --wsl --scenarios
node scripts/headless.mjs --wsl --surface --desktop --profile
node scripts/headless.mjs --wsl --dynamics
node scripts/headless.mjs --wsl --benchmark
node scripts/headless.mjs --wsl --benchmark --desktop
node scripts/headless.mjs --wsl --benchmark --profile
node scripts/headless.mjs --wsl --matrix > candidate.jsonl
node scripts/headless.mjs --wsl --matrix --profile >> candidate.jsonl
node scripts/compare.mjs ../../docs/benchmarks/before.jsonl candidate.jsonl
```

Use `--wsl` with Windows Node on PATH and Windows Chrome installed. Linux builds the bundle and Windows Node runs it from a temporary local directory. Omit the flag to launch a native `CHROME_BIN` or `google-chrome`. No desktop server is required. The matrix requests nine storage bindings if available. Use `--matrix --eight` to check the portable path. For other commands the portable path is the default and `--desktop` requests nine. The Earth benchmark also changes resolution with that flag.

Use the same adapter, browser, driver and binding count for a regression comparison. The comparison command rejects a changed browser, reported adapter, step budget, seed, binding count, status or SHA-256 digest. The four digests cover all words of settled rest, crust, tag and fault, including padding. The adapter string alone cannot identify the physical card or driver. Browser versions, drivers and other devices may differ in floating-point math. Generate a local baseline before changing them.

## Execution and ownership

`createPlateCore` accepts a caller-owned initialized WebGPU renderer. Its Work graph has a single writer for simulation time, no animation loop and no dependency on application state. The desktop owns pacing, rendering, inspection and workers. Only an explicit advance or exact step count moves the world. The frame driver caps the time it requests under load. Replay compares equal budgets or step counts, regardless of wall time.

The [pipeline](../packages/sim/src/plateSim/pipeline.ts) links each stage to its predecessor. The [stage table](../packages/sim/README.md#step-order-and-resource-dependencies) lists reads, writes and frequency. Mutating tasks use `.cache("none")` and put effects inside Work's execution callback. Buffer dependencies use WebGPU queue order. A compute submission can return before execution finishes. A geological checkpoint must complete before the next timestep is selected. Surface extraction has a separate uncached graph and never supplies physical feedback.

- The CPU selects a bounded step from the maximum active spin, updates rotation and hotspot uniforms and maintains seeded decisions. At each twelfth step it settles the census, crust and arc accounts, mantle coupling, angular velocity, welding, rifting, strain, rank and detached plates. The maximum displacement remains 0.3 cells. A failed partial step requires a reset.
- The GPU evolves cells, transports crust, erodes, flexes, propagates faults and folds, computes mantle heat and flow, accumulates force, torque, area and mass statistics and identifies pieces. The [experimental continuous dynamics path](plateDynamics.md) keeps rotation, force integration and the speed limit on device for a shadow trajectory. It has no production allocation. GPU integration showed no consistent advantage and event handling still needs the census.
- One slot uses three pairs of four floats for settled and intermediate rest, crust and tag. Rest packs position, sediment and one-based owner. Crust stores continental thickness, squeeze, heat and age. Tag carries cause, direction and volcanic rock. Fault stores closing, river change, flexure and stacked rock or uplift. One additional float stores folds. Views attach their own line and probe buffers and eight 180 × 90 RGBA16F textures (1,036,800 bytes). The headless path needs none of these view resources.
- For levels 8 and 9 a cell increments one of 32 integer banks selected by the low bits of the invocation index. Each bank has 48 rows of 32 words. The 48 × 48 plate-pair table is shared in the same binding. The reduction combines banks into the existing 3,840-word census in ascending order every twelfth step. Mantle drive uses 32 banks of 48 signed four-word rows, collapsed at each mantle update. Extra storage is 205,824 + 24,576 bytes. Modulo-2³² addition preserves existing fixed-point differences and rollover semantics. No floating-point atomic sums and no extra binding on the cell passes are required. At lower levels each path writes directly to the compact buffer.
- Ageing addresses fault channels as separate scalar words so an uplift write cannot overwrite a neighbour's concurrent read of closing or flexure. Capture and docking stage destinations before changing owners. Component labels decrease via atomic minima. After a bounded number of rounds a disagreement flag vetoes capture and parting if a component is unsettled. Only roots need to report component sizes. The compact table is cleared even for inactive plates. Reset also invalidates prior mantle flow. These safeguards and the test fixtures do not prove convergence for every possible geometry.

## Synchronization audit

| Consumer                                      | Transfer and schedule                                      | Why and when                                                                                                                                                                                                                                                                             |
| --------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Census, mantle, forces, strain and accounting | One 16,128-byte map per 12 steps, or 15,360 without mantle | Two ordered copies share a map. CPU event decisions use the complete checkpoint. No per-step velocity read.                                                                                                                                                                              |
| Rifting                                       | 3,428 bytes per survey                                     | Three ordered dispatches count candidate cuts. CPU selection needs the candidate statistics after the census.                                                                                                                                                                            |
| Components and fragment capture               | 588 bytes per tidy with rifting enabled                    | Labels, counts and adoption stay on device. The CPU needs the unsettled flag and runner-up summary to allocate new plates. Copy after labelling overlaps adoption. Any split is queued after adoption in the same checkpoint. Tidy follows topology changes or the next 5 Myr threshold. |
| Climate                                       | 129,600 bytes on demand                                    | A fixed four-sample lookup feeds the [CPU solver](climate.md#from-the-moving-crust-to-the-climate-grid). The desktop refreshes at 2 Myr intervals while visible. No effect on the step graph.                                                                                            |
| Hover and selection                           | 64 bytes per tile, throttled at 120 and 300 ms plus clicks | The view waits for a coherent description before its next turn. Polling the same tile twice in one frame reuses the first result.                                                                                                                                                        |
| Snapshot and validation                       | Four buffers, 67,240,000 bytes at level 9 after motion     | Whole-world export and reference measurements use parallel reads outside the normal step loop. Snapshot and standalone measure each need full fields. At step zero CPU mirrors suffice. Desktop Earth scoring pauses at the final whole step.                                            |
| Pacing and profiling                          | Queue completion promises and optional query buffers       | Desktop tracks two turns in flight without blocking on each draw. Only the benchmark adds explicit drain fences and timestamp resolution.                                                                                                                                                |

Staging owns one idle buffer per device and byte size per engine. Overlap rents a different buffer. Data is copied out before unmapping. Failure, disposal or a duplicate idle buffer causes destruction. Native access is isolated to the Three backend adapter with public single-attribute reads as fallback. Large diagnostic snapshots stay outside the small-buffer pool. Concurrent snapshot and climate requests share in-flight results keyed by renderer, planet and step. Reset retires the old graph and generation. A late census or survey cannot change its replacement. Delaying a map changes elapsed time only.

Dispose the core before releasing the renderer. The resource registry disposes passes, textures and staging and removes owned attributes from Three's renderer cache. The cache adapter depends on Three r186 internals. The matrix compares storage, uniform, texture and readback bytes around each engine lifetime and checks that the native staging pool empties. This covers tracked resources. Driver caches and the full desktop heap are outside its scope.

## Measurement protocol

Windows Chrome 158 launched from WSL reported NVIDIA Lovelace and `isFallbackAdapter=false`. The host reported an RTX 4090 with driver 610.88. This is hardware WebGPU. The seed-42 Pangaea start uses six initial plates, 120 Myr of prior heating, default parameters and identical grids on both sides. The matrix runs 120 exact steps per sample with ten checkpoints. Each level gets a fresh engine. Renderer initialization is shared between levels within a browser invocation. The first run includes lazy shader creation and compilation. Each ordinary invocation then resets three times and profiles none of those runs. Each timestamp invocation instead takes one warm sample.

CPU submission is the synchronous duration of Three compute calls. Pipeline creation times record the synchronous API call only. Driver compilation can continue asynchronously. Cold elapsed time includes that work, unlike a sum of API calls. GPU queries cover ordered compute groups. A group with multiple dispatches has one timestamp interval. Values are quantized in about 65.5 µs increments and short passes can register zero. In timestamp runs the harness drains the queue after each block, then resolves queries. Ordinary runs drain only at the end. Map latency starts at `mapAsync` and includes any prior work still queued. The map window is the union of those intervals. The CPU checkpoint estimate is elapsed checkpoint time less that union and non-overlapping compute submissions. It includes staging, scheduling and decoding. These clocks overlap and must not be added together.

## Measured results

The [raw baseline](benchmarks/before.jsonl) and [updated runs](benchmarks/after.jsonl) each contain three ordinary and three timestamp invocations. Each line is a complete run. The [comparison](benchmarks/comparison.json) uses the median of nine warm wall samples and separately the median of three profiled samples. Cold medians include 120 steps. No outliers were removed. The [portable matrix](benchmarks/portable.jsonl) also completed on eight storage bindings at all four levels.

| Level | Steps/s before → after | Myr/s before → after | Warm ms before → after | Warm range ms before → after | Cold ms before → after |
| ----- | ---------------------: | -------------------: | ---------------------: | ---------------------------: | ---------------------: |
| 5     |              880 → 930 |      906.29 → 957.54 |          136.4 → 129.1 |            120–150 → 114–137 |            3795 → 3940 |
| 7     |            1047 → 1058 |      277.06 → 279.99 |          114.6 → 113.4 |             94–131 → 105–123 |            4162 → 3882 |
| 8     |              592 → 995 |       78.36 → 131.64 |          202.6 → 120.6 |            167–346 → 107–136 |            3932 → 3990 |
| 9     |              214 → 606 |         8.21 → 23.26 |          561.1 → 197.9 |            468–591 → 193–270 |            4410 → 4048 |

At levels 5 and 7 the differences are small relative to the observed spread. The level-8 and level-9 gains were 1.68× and 2.84×. Levels advance by different geological intervals, so compare a row against itself. The updated level-9 payload is 218,983,344 bytes (208.8 MiB), up 225 KiB. The checkpoint pool retained another 20,144 bytes while live. Tracked renderer bytes returned to zero after each matrix engine was disposed. No warm sample needed new compute pipelines. Cold level 9 created 37 instead of 34.

| Level |  Dispatches |    Maps | Mapped bytes on each run | CPU submission ms | CPU estimate per checkpoint ms |
| ----- | ----------: | ------: | -----------------------: | ----------------: | -----------------------------: |
| 5     | 2024 → 2034 | 35 → 25 |                  184,300 |        9.4 → 11.6 |                    0.36 → 0.38 |
| 7     | 1509 → 1515 | 28 → 18 |                  171,664 |       10.4 → 11.5 |                    0.22 → 0.25 |
| 8     | 1250 → 1293 | 24 → 14 |                  166,472 |         8.7 → 9.5 |                    0.23 → 0.18 |
| 9     | 1115 → 1135 | 22 → 12 |                  165,296 |       12.8 → 12.7 |                    0.26 → 0.25 |

**The reorganisation timer mostly measures waiting.** At level 9 it covered 542.4 of 561.1 ms before and 178.1 of 197.9 ms after. The corresponding map windows were 539.3 and 175.3 ms. The earlier 94% observation is plausible for wall time. In the first baseline's median sample the two concurrent 10-map streams each reported about 398 ms. Counting both as separate stalls would double-count the same waiting. After batching, the ordinary census uses a single map with identical byte volume.

The [incremental trials](benchmarks/trials.jsonl) isolate changes at level 9. The first baseline median of 468.5 ms became 463.1 ms with staging and batching. Splitting the plate counters brought a subsequent trial to 185.0 ms. Clearing piece summaries once, reporting roots and mapping before adoption yielded 180.6 ms with the summary map falling from 45.2 to 25.0 ms. Splitting mantle drive counters yielded 166.7 ms. These single-invocation medians illustrate the source of the gain. Use the repeated comparison above for throughput.

### GPU timestamps

Median GPU compute time over 120 steps was 19.27 → 22.41 ms at level 5, 67.70 → 64.03 ms at level 7, 154.40 → 68.29 ms at level 8 and 512.82 → 201.72 ms at level 9. Profiling adds fences and changes scheduling. At level 9 the explicit queue waits took 477.9 → 193.5 ms and query resolution took 17.1 → 11.3 ms. Those are separate profile samples from the wall timings above.

| Level 9 compute group           |        Before ms |         After ms |
| ------------------------------- | ---------------: | ---------------: |
| Faults                          |             9.44 |            10.35 |
| Flexure                         |             7.54 |            11.93 |
| Drainage                        |            15.86 |            23.40 |
| Crust movement                  |           248.18 |            39.58 |
| Fold lines                      |             5.11 |             5.18 |
| Ageing                          |           135.33 |            34.93 |
| Mantle                          |            22.68 |             2.69 |
| Counter reduction               |           absent |             0.13 |
| Rift survey                     |             1.90 |             1.57 |
| Split and back arc              | below resolution | below resolution |
| Fragment labelling and adoption |            56.82 |            66.91 |

Medians are computed independently. The major gain is lower contention during movement and ageing. Several groups measured slower, including unchanged flexure and drainage shaders. Fragment GPU samples spanned 49–82 ms before and 52–68 ms after. The profiled summary map fell from 57.3 to 36.4 ms at the median. Overlap reduced the blocking interval, with no demonstrated reduction in total fragment execution across repeated profiles. Keep tracking small-grid costs and fragment execution alongside throughput.

### Climate capture

On level 9 at step 13 the [GPU surface comparison](benchmarks/validation.jsonl) measured one map of 129,600 bytes (126.56 KiB) versus four maps totalling 67,240,000 bytes (64.13 MiB), a 518.83× reduction. The compact path averaged 2.875 ms across 16 warm extractions after a queue drain. The reference took 19.8 ms for the snapshot plus 19.1 ms to resample. At step zero first use, including address generation and compilation, cost 82.2 ms versus 21.7 ms for a CPU snapshot and sampling from the initial arrays. Engines without climate requests pay no lookup cost.

All land fractions matched exactly at both tested revisions across four levels and both binding limits. The largest absolute land-height difference was 0.651 mm. The 1 cm threshold allows for float32 arithmetic at kilometre scales. Classification of samples extremely close to sea level remains sensitive to rounding. The CPU solver and its surface reference remain available.

### Earth and controlled scenarios

The [Earth results](benchmarks/earth.jsonl) include the level-5 baseline (`initial`), updated run (`earth`), their profiles, both level-9 runs and the desktop score (`actual`). From Pangaea the last complete step at level 9 was 3,329 at 199.952622 Myr. Cold wall time including queue completion fell from 13.904 to 9.451 seconds (14.38 to 21.16 Myr/s). The updated run used 322 small maps, reusing staging 319 times. The level-5 cold run rose from 4.914 to 5.180 seconds and ended at step 192, 199.045262 Myr. These are single runs and include compilation. Both levels exactly matched their baseline status and geography.

Level 9 ended with 11 plates, six landmasses, 27.16% land, median land elevation 383 m and median sea-floor age 62.3 Myr. Land overlap was 12.36% versus 16.05% chance. At level 5 it was 13.90% versus 18.06%. Neither improved nor regressed against the matched baseline. The earlier approximate 8% versus 16% estimate used an unverified configuration. The old ocean-floor tail (324 Myr at p99) and poor geographic overlap remain [physical validation concerns](plateSimValidation.md). No model constants were fitted.

The [validation runs](benchmarks/validation.jsonl) cover stationary, continental convergence, subduction, spreading, transform, hotspot, welding, rifting, small fragment capture and large fragment parting. The eight- and nine-binding scenario summaries matched. Checks cover ownership, finite values, actual events, speeds, elevations, ages and crust plus sediment and signed ledgers. The largest relative residual was 0.380% in rifting, below the 1% scenario threshold. Stationary and both fragment cases had zero residual. The replay includes delayed census delivery across reset, a held snapshot, frame subdivision, multiple views and overlay changes. Exact equality is required on the same build and device for the tested trajectories.

### Desktop Chrome

The [desktop samples](benchmarks/interactive.jsonl) use a 1280 × 900 headless Chrome window against the Vite web app with hardware WebGPU, random start at level 9, seed 42, default terrain layers and speed 60. After 120 steps, sample for five seconds, or wait another ten seconds and sample for ten seconds for the warmed comparison. Count distinct textures returned by the main canvas GPU context's `getCurrentTexture()` and time successive acquisitions with `performance.now()`. These are rendering opportunities used by the application. The display compositor and input latency were not measured. The separate animation callback rate stayed near 120 Hz. End-of-window telemetry covers a shorter reporting interval. The faster simulation reaches a different age in a fixed wall interval.

| Canvas sample | Frames/s | Mean interval ms | p95 ms | Variance ms² |
| ------------- | -------: | ---------------: | -----: | -----------: |
| Early, before |     34.6 |            28.90 |  99.95 |        693.2 |
| Early, after  |     36.6 |            27.33 |  41.77 |       3387.4 |
| Warm, before  |     35.2 |            28.44 |  91.57 |        563.2 |
| Warm, after   |     43.3 |            23.07 |  41.72 |        101.8 |

Early variance increased despite the lower p95. Investigate first-use compilation and rare stalls with more traces before drawing a startup conclusion. The desktop smoke check exercised hover, selection, plate view, boundaries, temperature, a seed change while climate was running and a complete Pangaea score. The desktop matched headless time, plate count, simulated and Earth summaries, overlap and chance exactly. No shader compilation or GPU validation errors appeared. Chrome reported a missing favicon, an ignored power preference and Three warnings for Clock and PCFSoftShadowMap.

### Next measurements

Prioritize the many ordered component and adoption dispatches on tidy steps. Track convergence and exact ownership before changing their count. Profile cold compilation separately from the first census. Keep CPU topology and clock decisions until a GPU migration can remove a barrier without altering the step at which a decision applies. For climate, profile the CPU worker by system before choosing a GPU candidate. Verify candidate radiation or transport passes against the existing solver and count all transfers needed by the rest of the year.
