// A trackpad tick for the picture editor's sliders (round 6): reads one word per line on stdin and asks macOS for that
// haptic ("alignment" when a slider crosses zero, "level" at its ends, "generic" otherwise). Started once by
// electron/haptic.mjs and kept running. macOS only plays it on a Force Touch trackpad while a finger is on it, and may
// skip it for a process with no window; the helper prints "ok <pattern>" or "skip" per line so the caller can tell.

import AppKit
import Foundation

let performer = NSHapticFeedbackManager.defaultPerformer
setvbuf(stdout, nil, _IOLBF, 0)
while let line = readLine() {
  let word = line.trimmingCharacters(in: .whitespaces)
  let pattern: NSHapticFeedbackManager.FeedbackPattern
  switch word {
  case "alignment": pattern = .alignment
  case "level": pattern = .levelChange
  case "generic": pattern = .generic
  default:
    print("skip")
    continue
  }
  performer.perform(pattern, performanceTime: .now)
  print("ok \(word)")
}
