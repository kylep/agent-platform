# Honeybrook
Add `createWorld(terrain).root` directly to `createStage(canvas).scene`. Keep both return values.
Set the hour and call `world.update(dt, model)`, aim the stage camera, then call `stage.render(focus, dt)`.
Use seconds for dt and world coordinates for focus. The scene clock follows model.time for replay.
The stage prepares world batches before drawing. Use one active lighting setup per page.
Use `streaks: false` with createFx. The world supplies rain streaks and wetness, FX supplies splashes.
Copy attachment vectors if retaining them across frames. Call dispose on both world and stage.

## Preview
With the web Vite server running, open `/src/village3d/world/dev.html?cam=pond&t=3.1`.
Omit t to animate. Choose hero, square, garden, pond, woods, workshop, aerial, stream or hill.
Set tod from 0 to 24 and rain to 0 or 1. Read window.__scene.ready, .calls and .triangles.
The dev fixture uses the supplied map and sources with staged props and three crop ages.
The extra cast previews used the separate character package during integration testing.

## Check
From here run `TEST=1 BENCH=1 node capture.mts` using Node with TypeScript support.
Set ORIGIN for a non-default Vite address, OUT for PNGs, and pass camera names such as square-21 or garden-10-rain.
The final seven world-only views averaged 60 fps each on an M2 at 1728 × 1080 in Chromium Metal.
They used 47–95 draws and 524,504–950,636 triangles including shadows and finishing passes.
Frames reuse buffers. Larger populations can grow the initial 128 attachment records or instance storage.
