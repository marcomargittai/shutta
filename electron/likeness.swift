// How alike pictures look, for "More like this" when there is no search by picture: likeness <picture> <candidate>...
//
// Apple Vision's image feature print (VNGenerateImageFeaturePrintRequest, on this Mac, no network) of the picture and
// of each candidate; prints one JSON line per candidate in the order given: {"i":0,"d":0.73} (distance, smaller is
// more alike) or {"i":0,"e":"why"} when a candidate cannot be read. electron/likeness.mjs compiles it once. Fails with a
// line on stderr when the picture itself cannot be read.

import Foundation
import ImageIO
import Vision

func fail(_ message: String) -> Never {
  FileHandle.standardError.write("likeness: \(message)\n".data(using: .utf8)!)
  exit(1)
}

func say(_ line: String) {
  FileHandle.standardOutput.write((line + "\n").data(using: .utf8)!)
}

func print_(of path: String) throws -> VNFeaturePrintObservation {
  guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
        let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
    throw NSError(domain: "likeness", code: 1, userInfo: [NSLocalizedDescriptionKey: "cannot read"])
  }
  let request = VNGenerateImageFeaturePrintRequest()
  request.imageCropAndScaleOption = .scaleFill
  try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
  guard let o = request.results?.first else {
    throw NSError(domain: "likeness", code: 2, userInfo: [NSLocalizedDescriptionKey: "no print"])
  }
  return o
}

let args = CommandLine.arguments
guard args.count >= 2 else { fail("usage: likeness <picture> <candidate>...") }
let base: VNFeaturePrintObservation
do {
  base = try print_(of: args[1])
} catch {
  fail("cannot read \(args[1]): \(error.localizedDescription)")
}
for (i, path) in args.dropFirst(2).enumerated() {
  do {
    let other = try print_(of: path)
    var d: Float = 0
    try base.computeDistance(&d, to: other)
    say("{\"i\":\(i),\"d\":\(d)}")
  } catch {
    say("{\"i\":\(i),\"e\":\"\(error.localizedDescription.replacingOccurrences(of: "\"", with: ""))\"}")
  }
}
