// Where the subject is in a stretch of a film, for the Studio's Auto reframe and Camera tracking:
//   track <video> <in s> <dur s> <fps> subject           the person (else what draws the eye) in each frame
//   track <video> <in s> <dur s> <fps> box <x> <y> <w> <h>  one picked thing followed from frame to frame
//
// Reads the frames from <in> for <dur> seconds (AVAssetReader; each tick at <fps> takes the latest frame at or before
// it), turned the way the film plays. `subject` asks Apple Vision for people (VNDetectHumanRectanglesRequest) and, when
// there are none, for what draws the eye (VNGenerateAttentionBasedSaliencyImageRequest). `box` follows the given box
// (0..1 from the top left) with VNTrackObjectRequest. On this Mac, no network. Prints one JSON line per tick on stdout:
// {"t":<film seconds>,"x":..,"y":..,"w":..,"h":..,"c":<confidence>,"k":"person"|"salient"|"box"|"none"}, boxes 0..1
// from the top left. Compiled once with swiftc by electron/smart.mjs and cached.

import AVFoundation
import CoreImage
import Foundation
import Vision

func fail(_ message: String) -> Never {
  FileHandle.standardError.write("track: \(message)\n".data(using: .utf8)!)
  exit(1)
}

let args = CommandLine.arguments
guard args.count >= 6, let start = Double(args[2]), let dur = Double(args[3]), let fps = Double(args[4]), dur > 0, fps > 0 else {
  fail("usage: track <video> <in s> <dur s> <fps> subject | box <x> <y> <w> <h>")
}
let mode = args[5]
var picked: CGRect? = nil
if mode == "box" {
  guard args.count >= 10, let x = Double(args[6]), let y = Double(args[7]), let w = Double(args[8]), let h = Double(args[9]), w > 0, h > 0 else { fail("box needs x y w h") }
  // Vision's boxes start at the bottom left
  picked = CGRect(x: x, y: 1 - y - h, width: w, height: h)
} else if mode != "subject" {
  fail("mode is subject or box")
}

let asset = AVURLAsset(url: URL(fileURLWithPath: args[1]))
guard let track = asset.tracks(withMediaType: .video).first else { fail("no picture in \(args[1])") }
let tf = track.preferredTransform
let turn: CGImagePropertyOrientation = {
  let deg = Int((atan2(Double(tf.b), Double(tf.a)) * 180 / .pi).rounded())
  switch (deg + 360) % 360 {
  case 90: return .right
  case 180: return .down
  case 270: return .left
  default: return .up
  }
}()

let reader: AVAssetReader
do {
  reader = try AVAssetReader(asset: asset)
} catch {
  fail("cannot read \(args[1]): \(error.localizedDescription)")
}
let from = max(0, start - 0.25)
reader.timeRange = CMTimeRange(start: CMTime(seconds: from, preferredTimescale: 600), duration: CMTime(seconds: start + dur + 0.25 - from, preferredTimescale: 600))
let output = AVAssetReaderTrackOutput(track: track, outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
output.alwaysCopiesSampleData = false
guard reader.canAdd(output) else { fail("cannot decode this film's picture") }
reader.add(output)
guard reader.startReading() else { fail("cannot start reading: \(reader.error?.localizedDescription ?? "?")") }

func nextFrame() -> (CVPixelBuffer, Double)? {
  while let sample = output.copyNextSampleBuffer() {
    if let buf = CMSampleBufferGetImageBuffer(sample) {
      return (buf, CMSampleBufferGetPresentationTimeStamp(sample).seconds)
    }
  }
  return nil
}

let out = FileHandle.standardOutput
func say(_ t: Double, _ r: CGRect?, _ c: Float, _ k: String) {
  let b = r ?? CGRect(x: 0.25, y: 0.25, width: 0.5, height: 0.5)
  let f = { (v: CGFloat) in String(format: "%.4f", Double(v)) }
  let line = "{\"t\":\(String(format: "%.3f", t)),\"x\":\(f(b.minX)),\"y\":\(f(1 - b.maxY)),\"w\":\(f(b.width)),\"h\":\(f(b.height)),\"c\":\(String(format: "%.3f", c)),\"k\":\"\(r == nil ? "none" : k)\"}\n"
  out.write(line.data(using: .utf8)!)
}

let sequence = VNSequenceRequestHandler()
var last: VNDetectedObjectObservation? = picked.map { VNDetectedObjectObservation(boundingBox: $0) }
var lastBox: CGRect? = picked

let count = max(1, Int((dur * fps).rounded()))
var current = nextFrame()
var upcoming = nextFrame()
for k in 0..<count {
  let t = start + Double(k) / fps
  while let u = upcoming, u.1 <= t + 1e-4 {
    current = u
    upcoming = nextFrame()
  }
  guard let (buffer, _) = current else { fail("no frames at \(start) s") }
  if let seed = last {
    // follow the picked box
    let req = VNTrackObjectRequest(detectedObjectObservation: seed)
    req.trackingLevel = .accurate
    do {
      try sequence.perform([req], on: buffer, orientation: turn)
    } catch {
      say(t, lastBox, 0, "box")
      continue
    }
    if let o = req.results?.first as? VNDetectedObjectObservation, o.confidence > 0.25 {
      last = o
      lastBox = o.boundingBox
      say(t, o.boundingBox, o.confidence, "box")
    } else {
      say(t, lastBox, 0, "box")
    }
    continue
  }
  let handler = VNImageRequestHandler(cvPixelBuffer: buffer, orientation: turn, options: [:])
  let people = VNDetectHumanRectanglesRequest()
  people.upperBodyOnly = false
  let eye = VNGenerateAttentionBasedSaliencyImageRequest()
  do {
    try handler.perform([people, eye])
  } catch {
    say(t, nil, 0, "none")
    continue
  }
  // the biggest person, else everything that draws the eye
  if let p = (people.results ?? []).filter({ $0.confidence > 0.3 }).max(by: { $0.boundingBox.width * $0.boundingBox.height < $1.boundingBox.width * $1.boundingBox.height }) {
    say(t, p.boundingBox, p.confidence, "person")
  } else if let s = (eye.results?.first as? VNSaliencyImageObservation)?.salientObjects, !s.isEmpty {
    let top = s.sorted { $0.confidence > $1.confidence }.prefix(3)
    let all = top.dropFirst().reduce(top.first!.boundingBox) { $0.union($1.boundingBox) }
    say(t, all, top.first!.confidence, "salient")
  } else {
    say(t, nil, 0, "none")
  }
}
