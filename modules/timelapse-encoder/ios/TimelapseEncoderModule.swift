import AVFoundation
import CoreText
import ExpoModulesCore
import UIKit

// TL-1 + 22_FIX · the timelapse encoder. JS (src/lib/timelapse/frames.ts) hands over the unique
// stills and a per-output-frame plan: draw still a[f], then still b[f] over it at alpha t[f] — the
// cross-fade that makes stills read as motion. This writes an H.264 MP4 at a fixed size and frame
// rate. There is NO audio track: the writer is given one video input and nothing else.
//
// Each still is scaled to FILL the output (centre-cropped), drawn through UIImage so the JPEG's
// EXIF orientation (flips included) is honoured — a front-camera still is never mirrored.
//
// OVERLAY. When an ink is chosen the lock-in card (TIMELAPSE_XP_MOCK.html, phones 1–2) is drawn on
// every frame with Core Graphics / UIKit text: kicker, label, the time and XP counting up, the
// place, the invite line, and on the end hold the XP pill's pop and the turning rays. JS computes
// every per-frame value (frames.ts overlayAt); this only draws them, at the mock's sizes × 3.6.
// Mirrors the Android module (TimelapseEncoderModule.kt) — change both together.

struct OverlayOptions: Record {
  @Field var ink: String = "light"
  @Field var label: String = ""
  @Field var place: String? = nil
  @Field var handle: String? = nil
  @Field var accentOuter: String = "#FF7A3D"
  @Field var accent: String = "#FF9A3D"
  @Field var accentCore: String = "#FFD36B"
  @Field var time: [String] = []
  @Field var xp: [Double] = []
  @Field var pop: [Double] = []
  @Field var rays: [Double] = []
}

struct EncodeOptions: Record {
  @Field var frames: [String] = []
  @Field var a: [Int] = []
  @Field var b: [Int] = []
  @Field var t: [Double] = []
  @Field var output: String = ""
  @Field var width: Int = 1080
  @Field var height: Int = 1920
  @Field var fps: Int = 30
  @Field var bitrate: Int = 6_000_000
  @Field var overlay: OverlayOptions? = nil
  @Field var jobId: String = ""
}

enum TimelapseEncodeError: Error, LocalizedError {
  case noFrames
  case badPlan
  case writerFailed(String)
  case badFrame(String)

  var errorDescription: String? {
    switch self {
    case .noFrames: return "No frames to encode."
    case .badPlan: return "Bad frame plan."
    case .writerFailed(let m): return "Encoder failed: \(m)"
    case .badFrame(let p): return "Could not read frame \(p)"
    }
  }
}

public class TimelapseEncoderModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TimelapseEncoder")

    Events("onProgress")

    AsyncFunction("encode") { (options: EncodeOptions, promise: Promise) in
      DispatchQueue.global(qos: .userInitiated).async { [weak self] in
        do {
          let jobId = options.jobId
          let result = try TimelapseEncoderModule.run(options) { progress in
            guard !jobId.isEmpty else { return }
            self?.sendEvent("onProgress", ["jobId": jobId, "progress": progress])
          }
          promise.resolve(result)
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

  static func run(_ o: EncodeOptions, progress: (Double) -> Void) throws -> [String: Any] {
    guard !o.frames.isEmpty else { throw TimelapseEncodeError.noFrames }
    let total = o.a.count
    guard total > 0, o.b.count == total, o.t.count == total else { throw TimelapseEncodeError.badPlan }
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

    let size = CGSize(width: width, height: height)
    let painter = o.overlay.map { OverlayPainter($0, size: size) }

    // Two-slot cache: the plan only moves forward, so a frame needs the still it shows and the one
    // it fades to.
    var cache: [Int: UIImage] = [:]
    func still(_ i: Int) throws -> UIImage {
      if let hit = cache[i] { return hit }
      let p = path(o.frames[min(max(i, 0), o.frames.count - 1)])
      guard let decoded = UIImage(contentsOfFile: p) else { throw TimelapseEncodeError.badFrame(p) }
      cache[i] = decoded
      return decoded
    }

    var lastPct = -1
    for f in 0..<total {
      try autoreleasepool {
        let ai = o.a[f]
        let bi = o.b[f]
        let t = CGFloat(min(max(o.t[f], 0), 1))
        let blend = t > 0 && bi != ai
        for key in cache.keys where key != ai && !(blend && key == bi) { cache.removeValue(forKey: key) }
        let first = try still(ai)
        let second = try blend ? still(bi) : nil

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
        draw(first: first, second: second, alpha: t, painter: painter, frame: f, into: pb, size: size)
        let time = CMTime(value: CMTimeValue(f), timescale: fps)
        if !adaptor.append(pb, withPresentationTime: time) {
          throw TimelapseEncodeError.writerFailed(writer.error?.localizedDescription ?? "append")
        }
      }
      let pct = ((f + 1) * 100) / total
      if pct >= lastPct + 4 || f == total - 1 {
        lastPct = pct
        progress(Double(f + 1) / Double(total))
      }
    }
    cache.removeAll()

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
      "durationMs": Int(Double(total) * 1000.0 / Double(fps)),
    ]
  }

  private static func drawCover(_ image: UIImage, size: CGSize) {
    let iw = image.size.width, ih = image.size.height
    guard iw > 0, ih > 0 else { return }
    let scale = max(size.width / iw, size.height / ih)
    let w = iw * scale, h = ih * scale
    image.draw(in: CGRect(x: (size.width - w) / 2, y: (size.height - h) / 2, width: w, height: h))
  }

  private static func draw(
    first: UIImage, second: UIImage?, alpha: CGFloat, painter: OverlayPainter?, frame: Int,
    into pb: CVPixelBuffer, size: CGSize
  ) {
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
    drawCover(first, size: size)
    if let second = second {
      ctx.saveGState()
      ctx.setAlpha(alpha)
      drawCover(second, size: size)
      ctx.restoreGState()
    }
    painter?.draw(in: ctx, frame: frame)
    UIGraphicsPopContext()
  }
}

// ─────────────────────────────── the burned-in card ───────────────────────────────

private final class OverlayPainter {
  private let o: OverlayOptions
  private let size: CGSize
  private let s: CGFloat
  private let dark: Bool
  private let flame: Bool
  private let ink: UIColor
  private let pillColor = OverlayPainter.pill
  private let live = UIColor(red: 53 / 255, green: 208 / 255, blue: 127 / 255, alpha: 1)
  private let accentOuter: UIColor
  private let accent: UIColor
  private let accentCore: UIColor
  private let black: UIFont
  private let extraBold: UIFont
  private let bold: UIFont
  private let boldSmall: UIFont
  private let pillFont: UIFont

  static let pill = UIColor(red: 1, green: 122 / 255, blue: 61 / 255, alpha: 1)

  init(_ o: OverlayOptions, size: CGSize) {
    // Locals first: no stored property may be read before every one is set.
    let scale = size.width / 300
    let isDark = o.ink == "dark"
    let twilight = UIColor(red: 20 / 255, green: 14 / 255, blue: 34 / 255, alpha: 1)
    self.o = o
    self.size = size
    s = scale
    dark = isDark
    flame = o.ink == "flame"
    ink = isDark ? twilight : .white
    accentOuter = OverlayPainter.color(o.accentOuter) ?? OverlayPainter.pill
    accent = OverlayPainter.color(o.accent) ?? OverlayPainter.pill
    accentCore = OverlayPainter.color(o.accentCore) ?? OverlayPainter.pill
    black = OverlayPainter.font("Inter_900Black", size: 38 * scale, weight: .black)
    extraBold = OverlayPainter.font("Inter_800ExtraBold", size: 9.5 * scale, weight: .heavy)
    bold = OverlayPainter.font("Inter_700Bold", size: 12 * scale, weight: .bold)
    boldSmall = OverlayPainter.font("Inter_700Bold", size: 10.5 * scale, weight: .bold)
    pillFont = OverlayPainter.font("Inter_900Black", size: 15 * scale, weight: .black)
  }

  private static let registerLock = NSLock()
  nonisolated(unsafe) private static var registered = Set<String>()

  /** The bundled Inter face (expo-font embeds it), registered by file so the PostScript name is right. */
  static func font(_ file: String, size: CGFloat, weight: UIFont.Weight) -> UIFont {
    if let url = Bundle.main.url(forResource: file, withExtension: "ttf"),
       let provider = CGDataProvider(url: url as CFURL),
       let cg = CGFont(provider),
       let cfName = cg.postScriptName {
      let name = cfName as String
      registerLock.lock()
      if !registered.contains(file) {
        // Already registered (expo-font's UIAppFonts) just returns false — fine.
        _ = CTFontManagerRegisterGraphicsFont(cg, nil)
        registered.insert(file)
      }
      registerLock.unlock()
      if let f = UIFont(name: name, size: size) { return f }
    }
    return UIFont.systemFont(ofSize: size, weight: weight)
  }

  static func color(_ hex: String) -> UIColor? {
    var h = hex.trimmingCharacters(in: .whitespaces)
    if h.hasPrefix("#") { h.removeFirst() }
    guard h.count == 6, let v = UInt32(h, radix: 16) else { return nil }
    return UIColor(
      red: CGFloat((v >> 16) & 0xFF) / 255, green: CGFloat((v >> 8) & 0xFF) / 255, blue: CGFloat(v & 0xFF) / 255, alpha: 1
    )
  }

  private func attrs(_ font: UIFont, _ color: UIColor, kern: CGFloat = 0) -> [NSAttributedString.Key: Any] {
    [.font: font, .foregroundColor: color, .kern: kern]
  }

  /** Text width, and a line box `lh` × the font size tall, with the glyphs centred in it. */
  private func measure(_ text: String, _ a: [NSAttributedString.Key: Any]) -> CGSize {
    (text as NSString).size(withAttributes: a)
  }

  private func drawCentered(_ text: String, _ a: [NSAttributedString.Key: Any], centerX: CGFloat, top: CGFloat, boxH: CGFloat) {
    let sz = measure(text, a)
    (text as NSString).draw(at: CGPoint(x: centerX - sz.width / 2, y: top + (boxH - sz.height) / 2), withAttributes: a)
  }

  /** CG shadow offsets ignore the CTM; the context is flipped, so "down" is negative y. */
  private func shadow(_ ctx: CGContext, blur: CGFloat, dy: CGFloat, alpha: CGFloat) {
    guard !dark else { return }
    ctx.setShadow(offset: CGSize(width: 0, height: -dy), blur: blur, color: UIColor(white: 0, alpha: alpha).cgColor)
  }

  func draw(in ctx: CGContext, frame f: Int) {
    let time = f < o.time.count ? o.time[f] : ""
    let xp = f < o.xp.count ? Int(o.xp[f].rounded()) : -1
    let pop = CGFloat(f < o.pop.count ? o.pop[f] : 1)
    let rays = f < o.rays.count ? o.rays[f] : -1
    let place = (o.place ?? "").isEmpty ? nil : o.place
    let handle = (o.handle ?? "").isEmpty ? nil : o.handle

    let kickerColor = dark ? UIColor(red: 20 / 255, green: 14 / 255, blue: 34 / 255, alpha: 0.72) : UIColor(white: 1, alpha: 0.75)
    let subColor = dark ? UIColor(red: 20 / 255, green: 14 / 255, blue: 34 / 255, alpha: 0.72) : UIColor(white: 1, alpha: 0.8)
    let kickerA = attrs(extraBold, kickerColor, kern: 9.5 * s * 0.14)
    let labelA = attrs(bold, ink)
    let timeA = attrs(black, flame ? accent : ink, kern: -38 * s * 0.02)
    let pillA = attrs(pillFont, .white)
    let whereA = attrs(boldSmall, subColor)
    let inviteA = attrs(boldSmall, dark ? subColor : UIColor(white: 1, alpha: 0.82))

    // ── measure ──
    let kicker = "LOCKED IN"
    let dot = 6 * s
    let kickerW = dot + 6 * s + measure(kicker, kickerA).width
    let kickerH = 9.5 * s * 1.45
    let labelH = 12 * s * 1.45
    let timeH = 38 * s * 1.05
    let xpText: String? = xp >= 0 ? "+\(xp) XP" : nil
    let boltW = 13 * s
    let pillPadX = 11 * s, pillPadY = 5 * s
    let pillTextW = xpText.map { measure($0, pillA).width } ?? 0
    let pillW = pillPadX * 2 + boltW + 5 * s + pillTextW
    let pillH = pillPadY * 2 + 15 * s * 1.2
    let pinW = 10 * s
    let whereW = pinW + 4 * s + (place.map { measure($0, whereA).width } ?? 0)
    let whereH = 10.5 * s * 1.45

    var contentW = max(kickerW, measure(o.label, labelA).width, measure(time, timeA).width)
    if xpText != nil { contentW = max(contentW, pillW) }
    if place != nil { contentW = max(contentW, whereW) }
    let padTop = 12 * s, padBottom = 13 * s, padX = 16 * s
    let cardW = max(200 * s, contentW + padX * 2)
    var cardH = padTop + kickerH + 3 * s + labelH + 2 * s + timeH + padBottom
    if xpText != nil { cardH += 7 * s + pillH }
    if place != nil { cardH += 7 * s + whereH }
    let cx = size.width / 2
    let card = CGRect(x: cx - cardW / 2, y: size.height * 0.52, width: cardW, height: cardH)

    // ── rays (end hold only), behind the card ──
    if rays >= 0 {
      let center = CGPoint(x: card.midX, y: card.midY)
      let outer = 300 * s * 0.62 * 1.414 / 2
      ctx.saveGState()
      let wedges = CGMutablePath()
      var start: CGFloat = 0
      let rot = CGFloat(rays) * .pi / 180
      while start < 360 {
        let a0 = (start - 90) * .pi / 180 + rot
        wedges.move(to: center)
        wedges.addArc(center: center, radius: outer, startAngle: a0, endAngle: a0 + 6 * .pi / 180, clockwise: false)
        wedges.closeSubpath()
        start += 20
      }
      ctx.addPath(wedges)
      ctx.clip()
      let c = accent.withAlphaComponent(0.35).cgColor
      let clear = accent.withAlphaComponent(0).cgColor
      if let g = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: [c, c, clear] as CFArray, locations: [0, 0.29, 1]) {
        ctx.drawRadialGradient(g, startCenter: center, startRadius: 0, endCenter: center, endRadius: outer, options: [])
      }
      ctx.restoreGState()
    }

    // ── card ──
    let cardPath = UIBezierPath(roundedRect: card, cornerRadius: 20 * s)
    (dark ? UIColor(white: 1, alpha: 0.6) : UIColor(red: 20 / 255, green: 14 / 255, blue: 34 / 255, alpha: 0.38)).setFill()
    cardPath.fill()
    (dark ? UIColor(red: 20 / 255, green: 14 / 255, blue: 34 / 255, alpha: 0.14) : UIColor(white: 1, alpha: 0.18)).setStroke()
    cardPath.lineWidth = 1 * s
    cardPath.stroke()

    var y = card.minY + padTop
    // kicker: ● LOCKED IN
    let kx = cx - kickerW / 2
    ctx.saveGState()
    ctx.setShadow(offset: .zero, blur: 4 * s, color: live.cgColor)
    live.setFill()
    UIBezierPath(ovalIn: CGRect(x: kx, y: y + (kickerH - dot) / 2, width: dot, height: dot)).fill()
    ctx.restoreGState()
    let ksz = measure(kicker, kickerA)
    (kicker as NSString).draw(at: CGPoint(x: kx + dot + 6 * s, y: y + (kickerH - ksz.height) / 2), withAttributes: kickerA)
    y += kickerH + 3 * s

    ctx.saveGState()
    shadow(ctx, blur: 4 * s, dy: 1 * s, alpha: 0.38)
    drawCentered(o.label, labelA, centerX: cx, top: y, boxH: labelH)
    ctx.restoreGState()
    y += labelH + 2 * s

    ctx.saveGState()
    shadow(ctx, blur: 10 * s, dy: 2 * s, alpha: 0.35)
    drawCentered(time, timeA, centerX: cx, top: y, boxH: timeH)
    ctx.restoreGState()
    y += timeH

    if let xpText = xpText {
      y += 7 * s
      let pill = CGRect(x: cx - pillW / 2, y: y, width: pillW, height: pillH)
      ctx.saveGState()
      ctx.translateBy(x: pill.midX, y: pill.midY)
      ctx.scaleBy(x: pop, y: pop)
      ctx.translateBy(x: -pill.midX, y: -pill.midY)
      ctx.saveGState()
      ctx.setShadow(offset: CGSize(width: 0, height: -3 * s), blur: 10 * s, color: pillColor.withAlphaComponent(0.45).cgColor)
      pillColor.setFill()
      UIBezierPath(roundedRect: pill, cornerRadius: 12 * s).fill()
      ctx.restoreGState()
      // bolt (24-unit art)
      let bx = pill.minX + pillPadX
      let by = pill.midY - boltW / 2
      let k = boltW / 24
      let bolt = UIBezierPath()
      let pts: [(CGFloat, CGFloat)] = [(13, 2), (4, 14), (11, 14), (10, 22), (19, 10), (12, 10)]
      for (i, p) in pts.enumerated() {
        let pt = CGPoint(x: bx + p.0 * k, y: by + p.1 * k)
        if i == 0 { bolt.move(to: pt) } else { bolt.addLine(to: pt) }
      }
      bolt.close()
      UIColor.white.setFill()
      bolt.fill()
      let psz = measure(xpText, pillA)
      (xpText as NSString).draw(at: CGPoint(x: bx + boltW + 5 * s, y: pill.midY - psz.height / 2), withAttributes: pillA)
      ctx.restoreGState()
      y += pillH
    }

    if let place = place {
      y += 7 * s
      let wx = cx - whereW / 2
      let k = pinW / 24
      let ox = wx, oy = y + (whereH - pinW) / 2
      let pin = UIBezierPath()
      pin.move(to: CGPoint(x: ox + 12 * k, y: oy + 22 * k))
      pin.addCurve(to: CGPoint(x: ox + 5 * k, y: oy + 9 * k), controlPoint1: CGPoint(x: ox + 12 * k, y: oy + 22 * k), controlPoint2: CGPoint(x: ox + 5 * k, y: oy + 14 * k))
      pin.addCurve(to: CGPoint(x: ox + 12 * k, y: oy + 2 * k), controlPoint1: CGPoint(x: ox + 5 * k, y: oy + 5.1 * k), controlPoint2: CGPoint(x: ox + 8.1 * k, y: oy + 2 * k))
      pin.addCurve(to: CGPoint(x: ox + 19 * k, y: oy + 9 * k), controlPoint1: CGPoint(x: ox + 15.9 * k, y: oy + 2 * k), controlPoint2: CGPoint(x: ox + 19 * k, y: oy + 5.1 * k))
      pin.addCurve(to: CGPoint(x: ox + 12 * k, y: oy + 22 * k), controlPoint1: CGPoint(x: ox + 19 * k, y: oy + 14 * k), controlPoint2: CGPoint(x: ox + 12 * k, y: oy + 22 * k))
      pin.close()
      pin.append(UIBezierPath(ovalIn: CGRect(x: ox + 9.5 * k, y: oy + 6.5 * k, width: 5 * k, height: 5 * k)))
      pin.usesEvenOddFillRule = true
      subColor.setFill()
      pin.fill()
      let wsz = measure(place, whereA)
      (place as NSString).draw(at: CGPoint(x: wx + pinW + 4 * s, y: y + (whereH - wsz.height) / 2), withAttributes: whereA)
    }

    // ── invite, under the card ──
    if let handle = handle {
      ctx.saveGState()
      shadow(ctx, blur: 3 * s, dy: 1 * s, alpha: 0.4)
      drawCentered("philoi.app/\(handle)", inviteA, centerX: cx, top: card.maxY + 6 * s, boxH: 10.5 * s * 1.3)
      ctx.restoreGState()
    }
  }
}
