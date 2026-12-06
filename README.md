# Wawa Industries · Toy Factory

A procedural-animation toy factory in Three.js (WebGPU + TSL). Every robot is built from rigid parts with no skinning, and every motion is computed in code with no animation clips.

Live at https://toy-factory.wawasensei.dev

```bash
npm install
npm run dev   # http://localhost:5190
```

## Pages

| Page | What it is |
| --- | --- |
| `index.html` | Product landing for Wawabot: live 3D turntable (colour swatches re-spray the bot, click to poke, drag to turn), a five-colour line strip, and the live factory |
| `lab.html` | Each technique isolated on its own 3D stage, with parameters, a debug overlay and the solver explained (`src/lab/demos.ts`) |
| `factory.html` | Tour of the factory in two modes: scroll (pinned live view follows the station you read) or full screen (one station per screen, drag to look around, `N` for night) |
| `sandbox.html` | The original full-screen factory with the HUD and hotkeys, for recording |
| `friend.html` | The intro ad: Wawa Bot follows a mannequin, talks, laughs, toots and ends on a burst of hearts, on a timeline synced to a voiceover (`src/site/friend.ts`). Space starts and stops it. The voiceover file (`media/ad-vo.m4a`) is not in the repo, so without it the timeline runs on the wall clock |

Add `?clean` to `factory.html` for the factory alone, edge to edge, with no text (for capturing visuals): arrow keys change station, drag orbits, the wheel zooms, and the cursor hides when it rests.

The Wawabot model lives in `src/world/wawabot.ts` (body, shoulders and head as separate rigid pieces so the line can assemble it): the whole character is a chunky bevelled W on off-road wheels. The hopper drops the blank W, one arm snaps on the grin, the other the cyclops eye. It ships in a die-cut window box (white, navy and brand indigo; the robot stays visible inside). Brand marks on the wall and boxes are drawn from the site logo's vector paths in `src/core/labels.ts`.

Shared 3D plumbing: `src/core/view.ts` (`View3D`: renderer, post pipeline, container sizing, pointer, pause offscreen) and `src/factory/factoryView.ts` (`FactoryView`: the whole factory in any container, with camera shots). Site styles come from the design: `src/site/styles.css` and `src/site/od.css`.

## Controls

| Input | Action |
| --- | --- |
| Move the cursor | Wall bots, scanner, toys and the centipede watch it |
| Swipe across the lamps | Push the Verlet ropes |
| `N` | Day / night (animated blend, bloom) |
| `D` | Debug: foot targets, homes, bone chains, ropes, look rays |
| `X` | Christmas re-skin of the packing station and the centipede |
| `H` | Hide UI (for recording) |
| `0`–`6` | Camera shots (`0` is the whole hall) |

URL flags: `?night`, `?debug`, `?xmas`, `?shot=3`.

The orbit camera is clamped to the inside of the hall (`HALL` in `world/terrain.ts`), which is closed on all four sides.

## The line (left → right)

Station names, lab lessons and their numbers come from one place: `src/core/techniques.ts`.

| # | Station | Technique | Code |
| --- | --- | --- | --- |
| 01 | Bodies fall through a roof feed into the hopper, bounce on the pallet | Bounce & Settle: damped spring | `world/stations.ts` → `Hopper`, `Toy.update` |
| 02 | Arms place shoulders + head | Reaching Arm: two-bone IK | `math/ik.ts` `solveTwoBone`, `IKArm` |
| 03 | Snake arm spray-paints (TSL wipe) | Tentacle Arm: FABRIK | `math/ik.ts` `solveFabrik`, `PaintStation` |
| 04 | Scanner head, wall watchers, toy eyes | Head Tracking: look-at | `entities/lookHead.ts`, `math/spring.ts` |
| 05 | Lamps on ropes (plus the 01 spring on the box) | Swinging Rope: Verlet rope | `physics/verlet.ts`, `physics/antenna.ts`, `PackStation` |
| 06 | Centipede carries boxes up to shipping | Walking Carrier: chain & gait | `entities/centipede.ts`, `entities/legs.ts`, `world/terrain.ts` |

## Where the boxes go

Every packed box is pushed onto an accumulating roller conveyor (`world/conveyor.ts`) that runs to the loading bay. When an empty centipede segment walks past, a kicker sends the front box onto it. The centipede climbs the stairs to the shipping mezzanine and side-transfers each box onto the outbound conveyor, which carries it through a strip curtain into the wall hatch. Then it walks down the ramp and back along the front of the line, with a U-turn. `world/logistics.ts` holds the hand-offs. The loop and the conveyors share one arc-length path helper, `world/path.ts`.

The conveyor is indexed (stop-and-go): `world/line.ts` advances one pitch per cycle, and stations work during the dwell.

Each solver lives in its own module with no scene dependencies (`math/ik.ts`, `math/spring.ts`, `physics/verlet.ts`, `world/terrain.ts` `heightAt`), so a per-technique page can import it directly.

Look (`core/palette.ts`, `world/factory.ts`, `app.ts`): white machines and robots against a warm polished-concrete floor, cool light-grey walls, and a dark roof with a few deep beams. The roof casts the sun's shadow, so a warm sun only reaches the floor as soft patches under the skylights (`SKYLIGHTS`, `SUN`), with a cool sky fill everywhere else. The pendant lamps add warm pools on the line. A gentle contrast curve runs after tone mapping, and at night the same skylights let in cool moonlight.

Debug hook in the console (sandbox and factory pages): `factoryDebug.advance(seconds)` runs the simulation forward at a fixed 60 Hz.

## License

MIT, see `LICENSE`.
