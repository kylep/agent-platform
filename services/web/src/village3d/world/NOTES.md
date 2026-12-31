# Honeybrook
Add createWorld(terrain).root directly to createStage(canvas).scene. Keep both return values.
Set the hour and call world.update(dt, model), aim the camera, then stage.render(focus, dt).
Use seconds for dt and world coordinates for focus. The animation clock follows model.time.
The finale blends over 7.35 seconds of dt. It fades out when model.act changes.
Use one lighting setup per page. Copy attachment vectors before retaining them across frames.
Use streaks false with createFx. The world supplies rain streaks and wetness, FX supplies splashes.
Call dispose on both world and stage.

## Preview
Open /src/village3d/world/dev.html?mode=party&cam=festival&finale=8&t=3.1 in the web Vite server.
Omit t to animate. Set finale=0 to watch the lights come on. Set tod=10 or rain=1 or after=1.
Try cam=beacon, toys, lanes, flag, garden, canopy, boat or balloon. Use mode=site&built=5 for assembly.
The fixture uses the supplied map and sources. window.__scene exposes ready, calls and triangles.

## Check
From here run TEST=1 node capture.mts with Node TypeScript support. Use OUT for PNGs and ORIGIN for Vite.
Use PARAMS='mode=party&finale=8' CAST=1 node capture.mts festival friends-18 for staged cast shots.
Use FIXTURE=/path/to/state.json node capture.mts live to load the session through the simulation.
Benchmark with PARAMS='mode=stress&finale=8' BENCH=1 node capture.mts aerial hero square garden.
Those four world-only views with 120 builds measured 60 fps each in Chromium Metal on M2 at 1728 × 1080.
They used 50–97 draws and 616,956–1,052,154 triangles including shadows and finishing passes.
