# GPU plate dynamics experiment

**Keep CPU motion and force balance as the default.** A GPU implementation can advance the continuous plate state between geological checkpoints. The coalesced block showed no consistent speed advantage, even when timed without the surrounding geological passes. The CPU still needs the census and plate state for crust accounting, break-up, welding and other discrete events. Replacing just the arithmetic would add GPU work without removing the checkpoint.

## Reproduce

From the workspace root with a WebGPU-capable Chrome installation, set `CHROME_BIN` to the executable if it differs from `google-chrome`.

```sh
pnpm --filter @geomancer/sim test:gpu --dynamics
pnpm --filter @geomancer/sim test:gpu --dynamics --desktop
```

The [test harness](../packages/sim/scripts/dynamics.ts) uses level 6, seed 42, ten initial plates and four twelve-step checkpoints. The second command requests the extra binding for the main engine's fold pass if supported. Both runs keep rifting and back arcs off and finish before the first random mantle turn. This isolates continuous motion from discretionary topology changes.

The reference engine supplies **live** integer force and mantle totals from the geological passes. A separate [TSL implementation](../packages/sim/src/plateSim/systems/plateDynamics.ts) uses those GPU buffers directly and retains its own rotation, spin and flow across all 48 steps. The CPU reference still drives the geological cells. This comparison establishes agreement on the same inputs. Divergence over a long simulation with GPU outputs feeding back into the cells remains untested.

## Dependencies and storage

Three uncached Work tasks run in order. The first timestep reduction runs after uploading the initial plate state.

1. **Motion** reads the current timestep and spin and left-multiplies each plate's quaternion by its incremental rotation. Each invocation writes only its own plate. Spin is constant for the block.
2. **Force integration** reads the same integer counters as the CPU census, subtracts the previous totals modulo 2³² and interprets the difference as signed before converting to float. It eases each plate's flow toward the mantle target, balances drag, slab pull, ridge push, collision resistance and grip, then updates the load and spin. Plates with mean area below one cell retire.
3. **Timestep reduction** scans up to 48 speeds in fixed order in a separate dispatch. It stores the new timestep for the next motion block. The limit is `0.3 × cellAngle × (1 − 10⁻⁶) / max(nominalRate, fastestSpin)`. The one-part-per-million margin covers float32 arithmetic in length and division. No CPU speed read is needed per step. A separate test uses one stationary plate and a deliberately fast plate to verify zero rotation and a displacement between 0.29999 and 0.3 cells.

The force pass uses four storage bindings. Two are shared with the existing engine, the integer counters and the mantle drive. The extra two use 10,768 bytes in all.

| Buffer            | Contents                                                         | Bytes |
| ----------------- | ---------------------------------------------------------------- | ----: |
| State             | Six float32 vec4 rows per slot plus one global row               | 4,624 |
| Previous counters | 32 uint32 values per plate, matching the existing counter stride | 6,144 |

Each slot stores rotation, spin/active flag, load/slab transmission, flow/area, target/continental area and drive/hold. The global row stores the timestep and maximum speed. Reset uploads the initial rows and zeroed history. The engine's resource owner disposes buffers and passes.

## Numerical checks

The first run warms the shaders. The second repeats with separate timestamps. The third submits all fourteen dispatches in each block in one compute pass. At each checkpoint all 4,624 state bytes must match exactly across these runs, including resets and changes in timing. This is a same-device and same-build guarantee for this fixture.

The CPU uses double precision and the GPU uses float32. Test bounds account for the timestep margin, 48 normalizations and float32 rounding of cell counts.

| Quantity                                   | Bound                                                                                   |
| ------------------------------------------ | --------------------------------------------------------------------------------------- |
| Speed, spin, drive, flow                   | Absolute error ≤ 10⁻⁷ radians per Myr                                                   |
| Rotation                                   | Absolute component error ≤ 3 × 10⁻⁶                                                     |
| Timestep                                   | Relative error ≤ 3 × 10⁻⁶                                                               |
| Mean area and continental area             | Absolute error ≤ 0.001 cells                                                            |
| Hold and fraction of slab pull transmitted | Relative hold error ≤ 10⁻⁶ and absolute fraction error ≤ 10⁻⁶                           |
| Load                                       | Zero without contact. Otherwise implied speed deficit error ≤ 3 × 10⁻⁶ of nominal speed |

Load converts a speed deficit into stress by multiplying by hold and dividing by contact length. The check reverses that scaling, so short contacts on large plates get the same velocity bound as other contacts. Raw load error is also reported.

## Measurements

Windows Chrome 158 on an NVIDIA RTX 4090, invoked from WSL. Values below are means per call for the eight-binding run. CPU times come from 2,000 iterations on a private copy of the final checkpoint. Motion includes updating the CPU mirrors of the uniforms. CPU integration includes mantle coupling and force balance on decoded inputs. These timings exclude census decoding, the GPU upload performed when a shader uses the uniforms and any queue waits.

| Operation                                               | CPU work (µs) | GPU execution (µs) | CPU submission to Three (µs) |
| ------------------------------------------------------- | ------------: | -----------------: | ---------------------------: |
| One turn                                                |          1.95 |               12.3 |                         35.4 |
| Mantle and force integration                            |          1.30 |               49.2 |                         25.0 |
| Maximum speed and timestep                              |          0.25 |               32.8 |       Below timer resolution |
| Twelve turns, one integration and one timestep together |          25.0 |              131.1 |                         50.0 |

WebGPU timestamp queries measure execution in the compute pass. Submission measures the synchronous `renderer.compute` call. CPU and GPU intervals can overlap. The GPU values use 48 turn samples and four samples each for integration, timestep and combined blocks. Timestamps on this adapter were quantized in approximately 65.5 µs increments, so individual short passes have substantial uncertainty. Isolated measurements resolve queries after each dispatch. The combined block resolves once and estimates an optimistic submission cost because a complete model would interleave geological dispatches with each turn.

The twelve verification reads totalled 55,488 bytes and took 40.1 ms after waiting for prior queue work. Those waits were deliberately excluded from the read latency. The comparison reported a maximum spin error of 3.8 × 10⁻⁹ rad/Myr and a maximum quaternion component error of 2.15 × 10⁻⁶. The fast plate moved 0.2999997 cells.

The nine-binding run passed the same reset and batching checks with identical maximum errors. Its combined block averaged 26.0 µs of CPU work or 65.5 µs of GPU execution with 25.0 µs of CPU submission. Verification reads took 30.7 ms. The standalone dynamics kernels are the same in both runs. The difference between the GPU means is only one timestamp increment.

Repeating the experiment on the final working tree produced the same maximum errors and exact replay at both limits. The eight-binding block averaged 34.65 µs CPU, 32.77 µs GPU execution and 50 µs submission. The nine-binding block averaged 37.85 µs CPU, 49.15 µs GPU execution and 125 µs submission. The apparent 1.88 µs GPU advantage in the first repeat is below timestamp resolution and excludes submission. All four sets of measurements are in the [validation records](benchmarks/validation.jsonl).

The experiment adds no buffers to the production engine. A production migration would have to make the plate rows available to the existing eight- and nine-binding cell passes, preserve CPU visibility of the exact simulation clock, and remove the dependency of discrete events on a complete census. Revisit migration if this can eliminate a synchronization point, then compare end-to-end throughput and long-run geology before enabling GPU feedback.
