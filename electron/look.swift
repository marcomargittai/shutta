// What a picture shows, for "More like this" when a shot has no words of its own: look <picture>
//
// Apple Vision's image classifier (VNClassifyImageRequest, on this Mac, no network) reads the picture and prints its
// labels as JSON lines on stdout, best first: {"w":"car","c":0.81}. electron/look.mjs compiles it once and keeps the
// telling ones. Fails with a line on stderr.

import Foundation
import ImageIO
import Vision

func fail(_ message: String) -> Never {
  FileHandle.standardError.write("look: \(message)\n".data(using: .utf8)!)
  exit(1)
}

let args = CommandLine.arguments
guard args.count >= 2 else { fail("usage: look <picture>") }
guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: args[1]) as CFURL, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { fail("cannot read \(args[1])") }

let request = VNClassifyImageRequest()
do {
  try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
} catch {
  fail(error.localizedDescription)
}
let found = (request.results ?? []).filter { $0.confidence > 0.1 }.sorted { $0.confidence > $1.confidence }.prefix(30)
for o in found {
  let line = "{\"w\":\"\(o.identifier.replacingOccurrences(of: "\"", with: ""))\",\"c\":\(o.confidence)}\n"
  FileHandle.standardOutput.write(line.data(using: .utf8)!)
}
