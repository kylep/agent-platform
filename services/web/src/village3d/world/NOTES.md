# Honeybrook
Add createWorld(terrain).root directly to createStage(canvas).scene. Keep both return values.
Set the hour and call world.update(dt, model), aim the camera, then stage.render(focus, dt).
Use seconds for dt and world coordinates for focus. The animation clock follows model.time.
The finale blends over 7.35 seconds of dt. It fades out when model.act changes.
Use one lighting setup per page. Copy attachment vectors before retaining them across frames.
Use streaks false with createFx. The world supplies rain streaks and wetness, FX supplies splashes.
Call dispose on both world and stage.
Designs use the simulation's design ID, then theme, caption words and kind as fallbacks.
The prize tracker needs to see the loose find and pickup. A mid-carry snapshot only reports stone.

## Preview
Open /src/village3d/world/dev.html?mode=town&cam=town&finale=8&t=3.1 in the web Vite server.
Omit t to animate. Set finale=0 to watch the lights come on. Omit finale for daytime.
Try cam=lane, terrace, parade, bakery or roofs. Use mode=party&centre=music_stand&cam=concert.
Use mode=site&built=5 for assembly. window.__scene exposes ready, calls and triangles.

## Check
Run TEST=1 node capture.mts with Node TypeScript support. Set ORIGIN for Vite and OUT for PNGs.
Use W=608 SHEET=designs node capture.mts to render the sheet and test each slot of every build.
Use HAND=blue_driftglass node capture.mts carry to exercise pickup, release and pickup again.
Benchmark with PARAMS='mode=crowd&finale=8' BENCH=1 node capture.mts aerial hero square garden.
Those four world-only views with 120 lit builds measured 60 fps each in Chromium Metal on M2 at 1728 × 1080.
They used 55–108 draws and 701,000–1,105,434 triangles including shadows and finishing passes.
