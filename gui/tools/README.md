# Rendering the motion wallpapers

All six movies were made for AMS. The app ships the finished silent H.264 loops in `public/wallpapers`. It needs no drawing library, compiler or encoder at runtime.

To render the loops again, use an isolated tools directory with Node.js, `@napi-rs/canvas@0.1.80`, FFmpeg with libx264 and libwebp, and a C++17 compiler. Set `NODE_PATH` to that directory's node_modules. Use `FFMPEG` for the encoder path if needed.

Run these from `gui/tools`. The commands replace the generated assets.

```sh
node --expose-gc paint-wallpapers.cjs --motion
c++ -O3 -std=c++17 -fopenmp studio.cpp -o /tmp/ams-studio
node studio.cjs /tmp/ams-studio --motion
node wallpaper-thumbnails.cjs
```

MSVC also works with `cl /std:c++17 /O2 /fp:fast /openmp /EHsc studio.cpp` in a developer shell. Pass the path to the resulting executable to `studio.cjs`.

- **Night Ferry**, **First Snow**, **Lantern Tide** and **Solar Wind** use seeded drawing routines. A single periodic clock drives the water, weather, jellyfish and ribbons. Pass individual slugs after `--motion` to render a subset.
- **Caustic** samples a moving optical surface. Use `--glass-only` for this scene.
- **Beacon** uses an original generated coastal panorama in `beacon-env.png`. The renderer computes reflections on a moving water surface and sends the finished RGB frames to FFmpeg. Use `--beacon-only` for this scene. Keep the shoreline at 65% of the frame height, matching `sceneArtwork` in `app-layout.ts`. AMS displays the detailed WebP above the shoreline and caches only the water.
- Omitting `--motion` creates only the still versions. Each loop spans eight seconds at 24 fps. The frame after the last one is the start of the next cycle.

The nine additional Artwork stills are original image generations for this collection. Their packaged WebP files are the source for the gallery thumbnails. No external image or video service is used during playback.
