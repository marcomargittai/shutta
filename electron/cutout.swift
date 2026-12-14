// A person cut out of a stretch of a film, for the Studio: cutout <video> <in s> <dur s> <width> <height> <fps>
//
// Reads the frames from <in> for <dur> seconds (AVAssetReader, at <fps>: each output tick takes the latest frame at
// or before it), mattes the people in each with Apple Vision (VNGeneratePersonSegmentationRequest, balanced, run as a
// sequence so the matte stays steady from frame to frame), and writes <width>x<height> RGBA frames to stdout, the
// alpha being the matte (straight, not premultiplied). electron/breakdown.mjs pipes them into ffmpeg for a VP9 WebM
// with alpha. Progress as `FRAME <k> <n>` lines on stderr. Compiled once with swiftc by breakdown.mjs and cached.

import AVFoundation
import CoreImage
import Foundation
import Vision

func fail(_ message: String) -> Never {
  FileHandle.standardError.write("cutout: \(message)\n".data(using: .utf8)!)
  exit(1)
}

let args = CommandLine.arguments
guard args.count >= 7, let start = Double(args[2]), let dur = Double(args[3]), let W = Int(args[4]), let H = Int(args[5]), let fps = Double(args[6]), W > 0, H > 0, dur > 0, fps > 0 else {
  fail("usage: cutout <video> <in s> <dur s> <width> <height> <fps>")
}

let asset = AVURLAsset(url: URL(fileURLWithPath: args[1]))
guard let track = asset.tracks(withMediaType: .video).first else { fail("no picture in \(args[1])") }

// A phone film stored sideways: turn it the way it plays.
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
// From a little before the start, so the frame showing at <in> is there.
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

let request = VNGeneratePersonSegmentationRequest()
request.qualityLevel = .balanced
request.outputPixelFormat = kCVPixelFormatType_OneComponent8
let sequence = VNSequenceRequestHandler()
let context = CIContext(options: [.cacheIntermediates: false])
let srgb = CGColorSpace(name: CGColorSpace.sRGB)!

/// `image` stretched to exactly W x H, its corner at the origin.
func fit(_ image: CIImage) -> CIImage {
  let e = image.extent
  return image.transformed(by: CGAffineTransform(translationX: -e.origin.x, y: -e.origin.y).concatenating(CGAffineTransform(scaleX: CGFloat(W) / e.width, y: CGFloat(H) / e.height)))
}

let count = max(1, Int((dur * fps).rounded()))
var current = nextFrame()
var upcoming = nextFrame()
var rgba = [UInt8](repeating: 0, count: W * H * 4)
var matte = [UInt8](repeating: 0, count: W * H)
let bounds = CGRect(x: 0, y: 0, width: W, height: H)
let out = FileHandle.standardOutput

for k in 0..<count {
  let t = start + Double(k) / fps
  // The latest frame at or before t.
  while let u = upcoming, u.1 <= t + 1e-4 {
    current = u
    upcoming = nextFrame()
  }
  guard let (buffer, _) = current else { fail("no frames at \(start) s") }
  let picture = CIImage(cvPixelBuffer: buffer).oriented(turn)
  do {
    try sequence.perform([request], on: picture)
  } catch {
    fail("Vision: \(error.localizedDescription)")
  }
  context.render(fit(picture), toBitmap: &rgba, rowBytes: W * 4, bounds: bounds, format: .RGBA8, colorSpace: srgb)
  if let mask = request.results?.first?.pixelBuffer {
    context.render(fit(CIImage(cvPixelBuffer: mask)), toBitmap: &matte, rowBytes: W, bounds: bounds, format: .L8, colorSpace: nil)
  } else {
    for i in 0..<matte.count { matte[i] = 0 }
  }
  for i in 0..<(W * H) { rgba[i * 4 + 3] = matte[i] }
  rgba.withUnsafeBufferPointer { out.write(Data(buffer: $0)) }
  if k % 15 == 0 || k == count - 1 {
    FileHandle.standardError.write("FRAME \(k + 1) \(count)\n".data(using: .utf8)!)
  }
}
