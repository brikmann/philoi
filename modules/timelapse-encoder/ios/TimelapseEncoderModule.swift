import AVFoundation
import ExpoModulesCore
import UIKit

// TL-1 · the timelapse encoder. A lock-in films still JPEGs into a cache folder (JS picks which
// ones, in order, duplicates included — src/lib/timelapse/frames.ts); this writes them out as an
// H.264 MP4 at a fixed size and frame rate. There is NO audio track: the writer is given one video
// input and nothing else, so the file cannot carry sound.
//
// Each frame is scaled to FILL the output (centre-cropped), drawn through UIImage so the JPEG's
// EXIF orientation is honoured. An optional overlay PNG (the baked Save sticker) is drawn over
// every frame at the full output size; transparent pixels show the frame through.

struct EncodeOptions: Record {
  @Field var frames: [String] = []
  @Field var output: String = ""
  @Field var width: Int = 1080
  @Field var height: Int = 1920
  @Field var fps: Int = 30
  @Field var bitrate: Int = 6_000_000
  @Field var overlay: String? = nil
}

enum TimelapseEncodeError: Error, LocalizedError {
  case noFrames
  case writerFailed(String)
  case badFrame(String)

  var errorDescription: String? {
    switch self {
    case .noFrames: return "No frames to encode."
    case .writerFailed(let m): return "Encoder failed: \(m)"
    case .badFrame(let p): return "Could not read frame \(p)"
    }
  }
}

public class TimelapseEncoderModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TimelapseEncoder")

    AsyncFunction("encode") { (options: EncodeOptions, promise: Promise) in
      DispatchQueue.global(qos: .userInitiated).async {
        do {
          promise.resolve(try TimelapseEncoderModule.run(options))
        } catch {
          promise.reject("ERR_TIMELAPSE_ENCODE", error.localizedDescription)
        }
      }
    }

    // iOS has no public "is the screen locked" signal at the moment of backgrounding, so this
    // answers null and the JS side falls back to its AppState heuristic (lib/timelapse/grace.ts).
    Function("isScreenInteractive") { () -> Bool? in
      return nil
    }
  }

  private static func path(_ uri: String) -> String {
    if uri.hasPrefix("file://"), let url = URL(string: uri) { return url.path }
    return uri
  }

  static func run(_ o: EncodeOptions) throws -> [String: Any] {
    guard !o.frames.isEmpty else { throw TimelapseEncodeError.noFrames }
    let width = o.width, height = o.height, fps = Int32(max(1, o.fps))
    let outURL = URL(fileURLWithPath: path(o.output))
    try? FileManager.default.removeItem(at: outURL)

    let writer = try AVAssetWriter(outputURL: outURL, fileType: .mp4)
    let settings: [String: Any] = [
      AVVideoCodecKey: AVVideoCodecType.h264,
      AVVideoWidthKey: width,
      AVVideoHeightKey: height,
      AVVideoCompressionPropertiesKey: [
        AVVideoAverageBitRateKey: o.bitrate,
        AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
        AVVideoMaxKeyFrameIntervalKey: Int(fps),
      ],
    ]
    let input = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
    input.expectsMediaDataInRealTime = false
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(
      assetWriterInput: input,
      sourcePixelBufferAttributes: [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
        kCVPixelBufferWidthKey as String: width,
        kCVPixelBufferHeightKey as String: height,
        kCVPixelBufferCGImageCompatibilityKey as String: true,
        kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
      ]
    )
    guard writer.canAdd(input) else { throw TimelapseEncodeError.writerFailed("cannot add input") }
    writer.add(input)
    guard writer.startWriting() else {
      throw TimelapseEncodeError.writerFailed(writer.error?.localizedDescription ?? "startWriting")
    }
    writer.startSession(atSourceTime: .zero)

    let overlay: UIImage? = o.overlay.flatMap { UIImage(contentsOfFile: path($0)) }
    let size = CGSize(width: width, height: height)

    var lastPath: String? = nil
    var lastImage: UIImage? = nil
    for (index, uri) in o.frames.enumerated() {
      try autoreleasepool {
        let p = path(uri)
        // Short sessions repeat frames back to back: decode once, not once per copy.
        let image: UIImage
        if p == lastPath, let cached = lastImage {
          image = cached
        } else {
          guard let decoded = UIImage(contentsOfFile: p) else { throw TimelapseEncodeError.badFrame(p) }
          image = decoded
          lastPath = p
          lastImage = decoded
        }
        while !input.isReadyForMoreMediaData {
          if writer.status == .failed {
            throw TimelapseEncodeError.writerFailed(writer.error?.localizedDescription ?? "failed")
          }
          usleep(2000)
        }
        guard let pool = adaptor.pixelBufferPool else { throw TimelapseEncodeError.writerFailed("no pixel buffer pool") }
        var buffer: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(nil, pool, &buffer)
        guard let pb = buffer else { throw TimelapseEncodeError.writerFailed("no pixel buffer") }
        draw(image: image, overlay: overlay, into: pb, size: size)
        let time = CMTime(value: CMTimeValue(index), timescale: fps)
        if !adaptor.append(pb, withPresentationTime: time) {
          throw TimelapseEncodeError.writerFailed(writer.error?.localizedDescription ?? "append")
        }
      }
    }

    input.markAsFinished()
    let done = DispatchSemaphore(value: 0)
    writer.finishWriting { done.signal() }
    done.wait()
    if writer.status != .completed {
      throw TimelapseEncodeError.writerFailed(writer.error?.localizedDescription ?? "finishWriting")
    }
    let bytes = (try? FileManager.default.attributesOfItem(atPath: outURL.path)[.size] as? NSNumber)?.intValue ?? 0
    return [
      "uri": outURL.absoluteString,
      "bytes": bytes,
      "durationMs": Int(Double(o.frames.count) * 1000.0 / Double(fps)),
    ]
  }

  private static func draw(image: UIImage, overlay: UIImage?, into pb: CVPixelBuffer, size: CGSize) {
    CVPixelBufferLockBaseAddress(pb, [])
    defer { CVPixelBufferUnlockBaseAddress(pb, []) }
    guard let ctx = CGContext(
      data: CVPixelBufferGetBaseAddress(pb),
      width: Int(size.width),
      height: Int(size.height),
      bitsPerComponent: 8,
      bytesPerRow: CVPixelBufferGetBytesPerRow(pb),
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
    ) else { return }
    ctx.setFillColor(UIColor.black.cgColor)
    ctx.fill(CGRect(origin: .zero, size: size))
    // UIKit's coordinate space (origin top-left) so UIImage.draw applies EXIF orientation.
    ctx.translateBy(x: 0, y: size.height)
    ctx.scaleBy(x: 1, y: -1)
    UIGraphicsPushContext(ctx)
    let iw = image.size.width, ih = image.size.height
    if iw > 0, ih > 0 {
      let scale = max(size.width / iw, size.height / ih)
      let w = iw * scale, h = ih * scale
      image.draw(in: CGRect(x: (size.width - w) / 2, y: (size.height - h) / 2, width: w, height: h))
    }
    overlay?.draw(in: CGRect(origin: .zero, size: size))
    UIGraphicsPopContext()
  }
}
