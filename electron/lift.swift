// The subjects of a still lifted off its background with Apple Vision (round 4, the board's picture tools):
//   lift <picture> <out.png> all    -> one PNG with every subject, the background transparent (Remove background)
//   lift <picture> <out.png> each   -> <out>-1.png, <out>-2.png, ... one per subject (Separate layers)
//   lift <picture> <out.png> masks  -> <out>-1.png, ... one black and white mask per object, at the picture's own
//                                      size (round 6, the picture editor's smart select)
//   lift <picture> - text           -> one JSON line: the lines of words Vision reads, each {s, x, y, w, h} in 0..1
//                                      from the top left (round 8, Separate layers finds graphic layers)
// Prints the files written, one per line. VNGenerateForegroundInstanceMaskRequest (macOS 14). Compiled once by
// electron/lift.mjs and cached, like cutout.swift.

import CoreImage
import Foundation
import Vision

func fail(_ message: String) -> Never {
  FileHandle.standardError.write("lift: \(message)\n".data(using: .utf8)!)
  exit(1)
}

let args = CommandLine.arguments
guard args.count >= 4 else { fail("usage: lift <picture> <out.png> all|each|masks") }
let input = URL(fileURLWithPath: args[1])
let out = args[2]
let each = args[3] == "each"
let masks = args[3] == "masks"
guard let image = CIImage(contentsOf: input, options: [.applyOrientationProperty: true]) else { fail("cannot read \(args[1])") }

if args[3] == "text" {
  // the lines of words, accurate, no language correction (codes and prices stay as written)
  let read = VNRecognizeTextRequest()
  read.recognitionLevel = .accurate
  read.usesLanguageCorrection = false
  read.minimumTextHeight = 0.006
  let h = VNImageRequestHandler(ciImage: image, options: [:])
  do { try h.perform([read]) } catch { fail("vision: \(error.localizedDescription)") }
  var lines: [[String: Any]] = []
  for o in read.results ?? [] {
    guard let c = o.topCandidates(1).first else { continue }
    let b = o.boundingBox
    lines.append(["s": c.string, "c": Double(c.confidence), "x": Double(b.minX), "y": Double(1 - b.maxY), "w": Double(b.width), "h": Double(b.height)])
  }
  let json = try! JSONSerialization.data(withJSONObject: ["lines": lines])
  print(String(data: json, encoding: .utf8)!)
  exit(0)
}

let request = VNGenerateForegroundInstanceMaskRequest()
let handler = VNImageRequestHandler(ciImage: image, options: [:])
do { try handler.perform([request]) } catch { fail("vision: \(error.localizedDescription)") }
guard let result = request.results?.first, !result.allInstances.isEmpty else { fail("no subject found in this picture") }

let context = CIContext()
let space = CGColorSpace(name: CGColorSpace.sRGB)!
func write(_ instances: IndexSet, to path: String) {
  do {
    let buffer = try result.generateMaskedImage(ofInstances: instances, from: handler, croppedToInstancesExtent: false)
    try context.writePNGRepresentation(of: CIImage(cvPixelBuffer: buffer), to: URL(fileURLWithPath: path), format: .RGBA8, colorSpace: space)
    print(path)
  } catch { fail("write: \(error.localizedDescription)") }
}

func writeMask(_ k: Int, to path: String) {
  do {
    // the instance's soft mask scaled to the picture, written grey (white is the object)
    let buffer = try result.generateScaledMaskForImage(forInstances: IndexSet(integer: k), from: handler)
    let mask = CIImage(cvPixelBuffer: buffer)
    try context.writePNGRepresentation(of: mask, to: URL(fileURLWithPath: path), format: .L8, colorSpace: CGColorSpace(name: CGColorSpace.linearGray)!)
    print(path)
  } catch { fail("write: \(error.localizedDescription)") }
}

if masks {
  let base = out.hasSuffix(".png") ? String(out.dropLast(4)) : out
  for (i, k) in result.allInstances.enumerated() { writeMask(k, to: "\(base)-\(i + 1).png") }
} else if each {
  let base = out.hasSuffix(".png") ? String(out.dropLast(4)) : out
  for (i, k) in result.allInstances.enumerated() { write(IndexSet(integer: k), to: "\(base)-\(i + 1).png") }
} else {
  write(result.allInstances, to: out)
}
