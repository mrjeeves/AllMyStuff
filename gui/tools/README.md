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
- **Caustic** and **Ebb** sample a moving optical surface and a field of wave slopes. The renderer streams RGB frames directly to the encoder. Pass `--ebb-only` to render just Ebb. Keep its horizon centered and its sky static. AMS shows the full-resolution WebP above the horizon and caches just the water below it.
- Omitting `--motion` creates only the still versions. Each loop spans eight seconds at 24 fps. The frame after the last one is the start of the next cycle.

The nine additional Artwork stills are original image generations for this collection. Their packaged WebP files are the source for the gallery thumbnails. No external image or video service is used during playback.
