# Wallpaper feeds

Open the **Home** menu and choose **Background**. A layout sets the background for Home and AMS app windows on desktop and web. Your computer’s desktop and phone’s wallpaper stay as they are.

## Choose what plays

- **Artwork** has nine original stills. **Motion** has six silent eight-second loops. Choose a scene to preview it, then select **Motion on** to keep just its still frame. **Classic** keeps the previous backgrounds available.
- **Movie** previews a muted MP4 or WebM up to 64 MiB. Select **Apply to layout** to store it on this device. A fleet layout syncs a resized still frame with your other devices. Clearing site data removes the local movie.
- **Wallpaper feed → Rotate** repeats a list at an interval in minutes. Devices use the same clock, so opening Home later picks up the current item.
- **Wallpaper feed → Calendar** changes at local midnight. Each date holds until the next one. Sunset appears before the first date.
- **Wallpaper feed → Feed URL** follows a published list. Choose **Load preview**, check the publisher and select **Follow on this layout**. AMS checks for updates hourly while open and keeps the last successful background if a download fails.

A list can mix built-in scenes, **Image URL** and **Movie URL**. For one movie across several devices, use a rotating list with a single movie URL. Each device approves external downloads separately under **Background → Manage feed**. To stop a feed, apply a different background.

## Share in Chat

Choose **Wallpaper** in the Chat card picker. You can edit a copy of your current list before choosing **Send card**. Sending a list gives everyone the same snapshot. Sending a feed URL lets people follow future changes. Everyone in the conversation can see the URLs. Keep private links out of shared feeds.

Opening a chat makes no request to the publisher. **Load preview** contacts the displayed site, which can see your network address. AMS omits credentials and referrer information. Each recipient chooses whether to apply the feed.

## Publish your own

Open **Publish a feed** and choose **Download JSON**. Host the file and media together at a public HTTPS origin with cross-origin reads enabled. Use direct links without redirects, credentials, nonstandard ports, query strings or fragments. A published file can use relative paths.

```json
{
  "kind": "ams.wallpaper/v1",
  "name": "Weekend skies",
  "mode": "calendar",
  "items": [
    { "date": "2027-01-01", "movie": "sunrise.mp4" },
    { "date": "2027-01-02", "image": "mountains.jpg" },
    { "date": "2027-01-03", "preset": "Lagoon" }
  ]
}
```

For rotation, use `"mode": "rotate"`, add a whole-number `"minutes"` from 1 to 525600 and omit the dates. Give each item exactly one of `preset`, `image` or `movie`. The built-in names work offline. Use the exact spelling in the table. For a moving wallpaper, add ` Live` to a Motion name, for example `{"preset":"Beacon Live"}`. The same name without the suffix gives you a still.

| Collection | Names |
| --- | --- |
| Artwork | Stillwater, Tideline, Badlands, Sky Port, Mosslight, Blue Hour, Prism, Silk, Orbit |
| Motion | Caustic, Beacon, Lantern Tide, Night Ferry, Solar Wind, First Snow |
| Classic | Default, Aurora, Sunset, Lagoon, Iris, Midnight |

When one of the new scenes is your background, choosing **Wallpaper** in Chat starts a card for that scene. Sharing a built-in scene sends its name. Each recipient needs a version of AMS that includes it.

Use a name up to 64 characters. A published file can contain up to 1,000 entries within 256 KiB. Use a feed URL if the list is too big for a layout or an 8 KiB Chat message. Serve JPEG, PNG or WebP images up to 20 MiB and MP4 or WebM movies up to 64 MiB with their correct content types. Codec support depends on the device.

## Keep playback light

Use a short, seamless loop. AMS samples eligible clips up to 15 seconds on the first pass, then releases the decoder and replays cached frames. It bounds decoded frame storage and uses a smaller budget on phones. Longer movies and clips that cannot be cached use the built-in video player. Playback pauses in hidden or unfocused windows. Reduced motion shows the still frame.
