// Match the video types in the Chat media library. The platform decoder
// still determines whether a particular audio/video codec can play.
export function videoMime(name: string) {
  switch (name.match(/\.(\w+)$/)?.[1].toLowerCase()) {
    case "mp4":
    case "m4v": return "video/mp4";
    case "webm": return "video/webm";
    case "mov": return "video/quicktime";
    default: return "";
  }
}
