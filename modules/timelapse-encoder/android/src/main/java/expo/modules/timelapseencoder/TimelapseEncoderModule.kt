package expo.modules.timelapseencoder

import android.app.KeyguardManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.media.ExifInterface
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import android.net.Uri
import android.os.PowerManager
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.io.File
import kotlin.math.max
import kotlin.math.roundToInt

// TL-1 + 22_FIX · the timelapse encoder. JS (src/lib/timelapse/frames.ts) hands over the unique
// stills and a per-output-frame plan: draw still a[f], then still b[f] over it at alpha t[f] — the
// cross-fade that makes stills read as motion. This writes an H.264 MP4 through MediaCodec +
// MediaMuxer; only a video track is ever added to the muxer, so the file has no sound.
//
// Frames are drawn onto the encoder's input Surface with lockHardwareCanvas (API 23+; the app's
// minSdk is 26). A Surface stamps buffers with the wall clock, which is meaningless for a
// timelapse, so every output sample is re-timed to index / fps before it is muxed. AVC encoders
// configured like this emit no B-frames, so output order == input order and the re-timing holds.
//
// OVERLAY. When an ink is chosen the lock-in card (TIMELAPSE_XP_MOCK.html, phones 1–2) is drawn
// natively on every frame: kicker, label, the time and XP counting up, the place, the invite line,
// and on the end hold the XP pill's pop and the turning rays. JS computes every per-frame value
// (frames.ts overlayAt) — this only draws them, at the mock's sizes × 3.6 (300 px → 1080 px).

class OverlayOptions : Record {
  @Field val ink: String = "light"
  @Field val label: String = ""
  @Field val place: String? = null
  @Field val handle: String? = null
  @Field val accentOuter: String = "#FF7A3D"
  @Field val accent: String = "#FF9A3D"
  @Field val accentCore: String = "#FFD36B"
  @Field val time: List<String> = emptyList()
  @Field val xp: List<Double> = emptyList()
  @Field val pop: List<Double> = emptyList()
  @Field val rays: List<Double> = emptyList()
}

class EncodeOptions : Record {
  @Field val frames: List<String> = emptyList()
  @Field val a: List<Int> = emptyList()
  @Field val b: List<Int> = emptyList()
  @Field val t: List<Double> = emptyList()
  @Field val output: String = ""
  @Field val width: Int = 1080
  @Field val height: Int = 1920
  @Field val fps: Int = 30
  @Field val bitrate: Int = 6_000_000
  @Field val overlay: OverlayOptions? = null
  @Field val jobId: String = ""
}

class TimelapseEncodeException(message: String) : CodedException("ERR_TIMELAPSE_ENCODE", message, null)

class TimelapseEncoderModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("TimelapseEncoder")

    Events("onProgress")

    AsyncFunction("encode") { options: EncodeOptions ->
      try {
        encode(options)
      } catch (e: TimelapseEncodeException) {
        throw e
      } catch (e: Throwable) {
        throw TimelapseEncodeException(e.message ?: e.toString())
      }
    }

    // True = the screen is on and unlocked. Read the instant the app backgrounds: a lock-in keeps
    // counting through a locked phone but pauses on an app switch (TL-1 §3).
    Function("isScreenInteractive") {
      val ctx = appContext.reactContext ?: return@Function null
      val pm = ctx.getSystemService(Context.POWER_SERVICE) as? PowerManager
      val km = ctx.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
      if (pm == null) return@Function null
      pm.isInteractive && (km?.isKeyguardLocked != true)
    }
  }

  private fun path(uri: String): String =
    if (uri.startsWith("file:")) Uri.parse(uri).path ?: uri.removePrefix("file://") else uri

  /** Decoded upright: every EXIF orientation, flips included, so a still is never mirrored. */
  private fun decode(p: String, targetW: Int, targetH: Int): Bitmap {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(p, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw TimelapseEncodeException("Could not read frame $p")
    var sample = 1
    while (bounds.outWidth / (sample * 2) >= targetW / 2 && bounds.outHeight / (sample * 2) >= targetH / 2) sample *= 2
    val bmp = BitmapFactory.decodeFile(p, BitmapFactory.Options().apply { inSampleSize = sample })
      ?: throw TimelapseEncodeException("Could not read frame $p")
    val orientation = try {
      ExifInterface(p).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
    } catch (_: Exception) {
      ExifInterface.ORIENTATION_NORMAL
    }
    val m = Matrix()
    when (orientation) {
      ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> m.postScale(-1f, 1f)
      ExifInterface.ORIENTATION_ROTATE_180 -> m.postRotate(180f)
      ExifInterface.ORIENTATION_FLIP_VERTICAL -> { m.postRotate(180f); m.postScale(-1f, 1f) }
      ExifInterface.ORIENTATION_TRANSPOSE -> { m.postRotate(90f); m.postScale(-1f, 1f) }
      ExifInterface.ORIENTATION_ROTATE_90 -> m.postRotate(90f)
      ExifInterface.ORIENTATION_TRANSVERSE -> { m.postRotate(-90f); m.postScale(-1f, 1f) }
      ExifInterface.ORIENTATION_ROTATE_270 -> m.postRotate(-90f)
      else -> return bmp
    }
    val rotated = Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, m, true)
    if (rotated !== bmp) bmp.recycle()
    return rotated
  }

  private fun encode(o: EncodeOptions): Map<String, Any> {
    if (o.frames.isEmpty()) throw TimelapseEncodeException("No frames to encode.")
    val total = o.a.size
    if (total == 0 || o.b.size != total || o.t.size != total) throw TimelapseEncodeException("Bad frame plan.")
    val w = o.width
    val h = o.height
    val fps = o.fps.coerceAtLeast(1)
    val outFile = File(path(o.output))
    outFile.parentFile?.mkdirs()
    if (outFile.exists()) outFile.delete()

    val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, w, h).apply {
      setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
      setInteger(MediaFormat.KEY_BIT_RATE, o.bitrate)
      setInteger(MediaFormat.KEY_FRAME_RATE, fps)
      setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
    }
    val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
    codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
    val surface = codec.createInputSurface()
    codec.start()
    val muxer = MediaMuxer(outFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)

    val painter = o.overlay?.let { OverlayPainter(it, w, h) }
    val paint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
    val info = MediaCodec.BufferInfo()
    var track = -1
    var muxing = false
    var written = 0L
    val frameUs = 1_000_000L / fps

    fun drain(endOfStream: Boolean, timeoutUs: Long): Boolean {
      while (true) {
        val idx = codec.dequeueOutputBuffer(info, timeoutUs)
        when {
          idx == MediaCodec.INFO_TRY_AGAIN_LATER -> return false
          idx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
            track = muxer.addTrack(codec.outputFormat)
            muxer.start()
            muxing = true
          }
          idx >= 0 -> {
            val buf = codec.getOutputBuffer(idx)
            if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) info.size = 0
            if (info.size > 0 && buf != null && muxing) {
              info.presentationTimeUs = written * frameUs
              buf.position(info.offset)
              buf.limit(info.offset + info.size)
              muxer.writeSampleData(track, buf, info)
              written++
            }
            codec.releaseOutputBuffer(idx, false)
            if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return true
          }
        }
      }
    }

    // Two-slot cache: the plan only moves forward, so the stills a frame needs are the one it
    // shows and the one it fades to.
    val cache = HashMap<Int, Bitmap>(4)
    fun still(i: Int): Bitmap {
      cache[i]?.let { return it }
      val bmp = decode(path(o.frames[i.coerceIn(0, o.frames.size - 1)]), w, h)
      cache[i] = bmp
      return bmp
    }
    fun keepOnly(x: Int, y: Int) {
      val it = cache.entries.iterator()
      while (it.hasNext()) {
        val e = it.next()
        if (e.key != x && e.key != y) {
          e.value.recycle()
          it.remove()
        }
      }
    }
    fun drawCover(canvas: Canvas, bmp: Bitmap) {
      val scale = maxOf(w.toFloat() / bmp.width, h.toFloat() / bmp.height)
      val dw = bmp.width * scale
      val dh = bmp.height * scale
      canvas.drawBitmap(bmp, null, RectF((w - dw) / 2f, (h - dh) / 2f, (w + dw) / 2f, (h + dh) / 2f), paint)
    }

    var lastProgress = -1
    try {
      for (f in 0 until total) {
        val ai = o.a[f]
        val bi = o.b[f]
        val t = o.t[f].toFloat().coerceIn(0f, 1f)
        val blend = t > 0f && bi != ai
        keepOnly(ai, if (blend) bi else ai)
        val first = still(ai)
        val second = if (blend) still(bi) else null
        val canvas = surface.lockHardwareCanvas()
        try {
          canvas.drawColor(Color.BLACK)
          paint.alpha = 255
          drawCover(canvas, first)
          if (second != null) {
            paint.alpha = (t * 255f).roundToInt().coerceIn(0, 255)
            drawCover(canvas, second)
            paint.alpha = 255
          }
          painter?.draw(canvas, f)
        } finally {
          surface.unlockCanvasAndPost(canvas)
        }
        // Keep the encoder close behind: a Surface producer that races far ahead can have frames
        // dropped, and a dropped frame here is a shorter clip.
        var spins = 0
        while (f + 1 - written > 3 && spins < 200) {
          drain(false, 10_000)
          spins++
        }
        val pct = ((f + 1) * 100) / total
        if (o.jobId.isNotEmpty() && (pct >= lastProgress + 4 || f == total - 1)) {
          lastProgress = pct
          sendEvent("onProgress", mapOf("jobId" to o.jobId, "progress" to (f + 1).toDouble() / total))
        }
      }
      codec.signalEndOfInputStream()
      var guard = 0
      while (!drain(true, 10_000) && guard < 1000) guard++
    } finally {
      cache.values.forEach { it.recycle() }
      cache.clear()
      try { codec.stop() } catch (_: Exception) {}
      codec.release()
      surface.release()
      if (muxing) try { muxer.stop() } catch (_: Exception) {}
      muxer.release()
    }

    return mapOf(
      "uri" to Uri.fromFile(outFile).toString(),
      "bytes" to outFile.length().toDouble(),
      "durationMs" to (written * 1000.0 / fps),
    )
  }

  // ─────────────────────────────── the burned-in card ───────────────────────────────

  private inner class OverlayPainter(private val o: OverlayOptions, private val w: Int, private val h: Int) {
    // The mock is 300 px wide; the clip is 1080. Every size below is the mock's CSS px × S.
    private val s = w / 300f
    private val dark = o.ink == "dark"
    private val flame = o.ink == "flame"
    private val twilight = Color.rgb(20, 14, 34)
    private val ink = if (dark) twilight else Color.WHITE
    private val pillColor = Color.rgb(255, 122, 61)
    private val live = Color.rgb(53, 208, 127)

    private val black = font("Inter_900Black", Typeface.BOLD)
    private val extraBold = font("Inter_800ExtraBold", Typeface.BOLD)
    private val bold = font("Inter_700Bold", Typeface.BOLD)

    private fun font(name: String, fallbackStyle: Int): Typeface {
      val assets = appContext.reactContext?.assets
      if (assets != null) {
        try {
          return Typeface.createFromAsset(assets, "fonts/$name.ttf")
        } catch (_: Exception) {
        }
      }
      return Typeface.create(Typeface.SANS_SERIF, fallbackStyle)
    }

    private fun parse(hex: String, fallback: Int): Int = try { Color.parseColor(hex) } catch (_: Exception) { fallback }
    private val accentOuter = parse(o.accentOuter, pillColor)
    private val accent = parse(o.accent, pillColor)
    private val accentCore = parse(o.accentCore, pillColor)

    private fun textPaint(face: Typeface, sizePx: Float, color: Int, shadow: Boolean): Paint =
      Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = face
        textSize = sizePx
        this.color = color
        textAlign = Paint.Align.CENTER
        if (shadow && !dark) setShadowLayer(4f * s, 0f, 1f * s, Color.argb(100, 0, 0, 0))
      }

    private val kickerPaint = textPaint(extraBold, 9.5f * s, if (dark) Color.argb(184, 20, 14, 34) else Color.argb(191, 255, 255, 255), false).apply {
      letterSpacing = 0.14f
    }
    private val labelPaint = textPaint(bold, 12f * s, ink, true)
    private val timePaint = textPaint(black, 38f * s, ink, false).apply {
      letterSpacing = -0.02f
      if (!dark) setShadowLayer(10f * s, 0f, 2f * s, Color.argb(89, 0, 0, 0))
    }
    private val pillTextPaint = textPaint(black, 15f * s, Color.WHITE, false).apply { textAlign = Paint.Align.LEFT }
    private val wherePaint = textPaint(bold, 10.5f * s, if (dark) Color.argb(184, 20, 14, 34) else Color.argb(204, 255, 255, 255), false).apply {
      textAlign = Paint.Align.LEFT
    }
    private val invitePaint = textPaint(bold, 10.5f * s, if (dark) Color.argb(184, 20, 14, 34) else Color.argb(209, 255, 255, 255), true)

    private val cardFill = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = if (dark) Color.argb(153, 255, 255, 255) else Color.argb(97, 20, 14, 34)
    }
    private val cardStroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = 1f * s
      color = if (dark) Color.argb(36, 20, 14, 34) else Color.argb(46, 255, 255, 255)
    }
    private val pillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = pillColor
      setShadowLayer(10f * s, 0f, 3f * s, Color.argb(115, 255, 122, 61))
    }
    private val whiteFill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }
    private val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = live
      setShadowLayer(4f * s, 0f, 0f, live)
    }
    private val pinPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = wherePaint.color }
    private val raysPaint = Paint(Paint.ANTI_ALIAS_FLAG)

    private val bolt = Path().apply {
      moveTo(13f, 2f); lineTo(4f, 14f); lineTo(11f, 14f); lineTo(10f, 22f); lineTo(19f, 10f); lineTo(12f, 10f); close()
    }
    private val pin = Path().apply {
      // A 24-unit map pin: a round head over a point, with the hole punched.
      moveTo(12f, 22f)
      cubicTo(12f, 22f, 5f, 14f, 5f, 9f)
      cubicTo(5f, 5.1f, 8.1f, 2f, 12f, 2f)
      cubicTo(15.9f, 2f, 19f, 5.1f, 19f, 9f)
      cubicTo(19f, 14f, 12f, 22f, 12f, 22f)
      close()
      addCircle(12f, 9f, 2.5f, Path.Direction.CCW)
      fillType = Path.FillType.EVEN_ODD
    }

    private val padTop = 12f * s
    private val padBottom = 13f * s
    private val padX = 16f * s
    private val radius = 20f * s
    private val minCardW = 200f * s
    private val top = h * 0.52f
    private val cx = w / 2f

    private fun lineH(p: Paint, lh: Float) = p.textSize * lh

    /** Draws `text` centred in a line box of height `boxH` whose top is `y`. */
    private fun drawLine(canvas: Canvas, text: String, x: Float, y: Float, boxH: Float, p: Paint) {
      val fm = p.fontMetrics
      val baseline = y + (boxH - (fm.descent - fm.ascent)) / 2f - fm.ascent
      canvas.drawText(text, x, baseline, p)
    }

    fun draw(canvas: Canvas, f: Int) {
      val time = o.time.getOrNull(f) ?: ""
      val xp = o.xp.getOrNull(f)?.roundToInt() ?: -1
      val pop = (o.pop.getOrNull(f) ?: 1.0).toFloat()
      val rays = o.rays.getOrNull(f) ?: -1.0
      val place = o.place?.takeIf { it.isNotBlank() }
      val handle = o.handle?.takeIf { it.isNotBlank() }

      // ── measure ──
      val kicker = "LOCKED IN"
      val dot = 6f * s
      val kickerW = dot + 6f * s + kickerPaint.measureText(kicker)
      val kickerH = lineH(kickerPaint, 1.45f)
      val labelH = lineH(labelPaint, 1.45f)
      val timeH = lineH(timePaint, 1.05f)
      val xpText = if (xp >= 0) "+$xp XP" else null
      val boltW = 13f * s
      val pillPadX = 11f * s
      val pillPadY = 5f * s
      val pillTextW = xpText?.let { pillTextPaint.measureText(it) } ?: 0f
      val pillW = pillPadX * 2 + boltW + 5f * s + pillTextW
      val pillH = pillPadY * 2 + lineH(pillTextPaint, 1.2f)
      val pinW = 10f * s
      val whereTextW = place?.let { wherePaint.measureText(it) } ?: 0f
      val whereW = pinW + 4f * s + whereTextW
      val whereH = lineH(wherePaint, 1.45f)

      var contentW = maxOf(kickerW, labelPaint.measureText(o.label), timePaint.measureText(time))
      if (xpText != null) contentW = max(contentW, pillW)
      if (place != null) contentW = max(contentW, whereW)
      val cardW = max(minCardW, contentW + padX * 2)
      var cardH = padTop + kickerH + 3f * s + labelH + 2f * s + timeH + padBottom
      if (xpText != null) cardH += 7f * s + pillH
      if (place != null) cardH += 7f * s + whereH
      val card = RectF(cx - cardW / 2f, top, cx + cardW / 2f, top + cardH)

      // ── rays (end hold only), behind the card ──
      if (rays >= 0) {
        val ccy = card.centerY()
        val outer = 300f * s * 0.62f * 1.414f / 2f
        raysPaint.shader = RadialGradient(
          cx, ccy, outer,
          intArrayOf(withAlpha(accent, 89), withAlpha(accent, 89), withAlpha(accent, 0)),
          floatArrayOf(0f, 0.29f, 1f),
          Shader.TileMode.CLAMP,
        )
        canvas.save()
        canvas.rotate(rays.toFloat(), cx, ccy)
        val wedge = Path()
        var start = 0f
        while (start < 360f) {
          wedge.reset()
          wedge.moveTo(cx, ccy)
          wedge.arcTo(RectF(cx - outer, ccy - outer, cx + outer, ccy + outer), start - 90f, 6f)
          wedge.close()
          canvas.drawPath(wedge, raysPaint)
          start += 20f
        }
        canvas.restore()
      }

      // ── card ──
      canvas.drawRoundRect(card, radius, radius, cardFill)
      canvas.drawRoundRect(card, radius, radius, cardStroke)

      var y = card.top + padTop
      // kicker: ● LOCKED IN
      val kx = cx - kickerW / 2f
      canvas.drawCircle(kx + dot / 2f, y + kickerH / 2f, dot / 2f, dotPaint)
      kickerPaint.textAlign = Paint.Align.LEFT
      run {
        val fm = kickerPaint.fontMetrics
        val baseline = y + (kickerH - (fm.descent - fm.ascent)) / 2f - fm.ascent
        canvas.drawText(kicker, kx + dot + 6f * s, baseline, kickerPaint)
      }
      y += kickerH + 3f * s
      drawLine(canvas, o.label, cx, y, labelH, labelPaint)
      y += labelH + 2f * s
      if (flame) {
        val tw = timePaint.measureText(time)
        timePaint.shader = LinearGradient(cx - tw / 2f, 0f, cx + tw / 2f, 0f, intArrayOf(accentOuter, accent, accentCore), null, Shader.TileMode.CLAMP)
      }
      drawLine(canvas, time, cx, y, timeH, timePaint)
      timePaint.shader = null
      y += timeH

      if (xpText != null) {
        y += 7f * s
        val pill = RectF(cx - pillW / 2f, y, cx + pillW / 2f, y + pillH)
        canvas.save()
        canvas.scale(pop, pop, pill.centerX(), pill.centerY())
        canvas.drawRoundRect(pill, 12f * s, 12f * s, pillPaint)
        val bx = pill.left + pillPadX
        val by = pill.centerY() - boltW / 2f
        canvas.save()
        canvas.translate(bx, by)
        canvas.scale(boltW / 24f, boltW / 24f)
        canvas.drawPath(bolt, whiteFill)
        canvas.restore()
        val fm = pillTextPaint.fontMetrics
        val baseline = pill.centerY() - (fm.descent + fm.ascent) / 2f
        canvas.drawText(xpText, bx + boltW + 5f * s, baseline, pillTextPaint)
        canvas.restore()
        y += pillH
      }

      if (place != null) {
        y += 7f * s
        val wx = cx - whereW / 2f
        canvas.save()
        canvas.translate(wx, y + (whereH - pinW) / 2f)
        canvas.scale(pinW / 24f, pinW / 24f)
        canvas.drawPath(pin, pinPaint)
        canvas.restore()
        val fm = wherePaint.fontMetrics
        val baseline = y + (whereH - (fm.descent - fm.ascent)) / 2f - fm.ascent
        canvas.drawText(place, wx + pinW + 4f * s, baseline, wherePaint)
      }

      // ── invite, under the card ──
      if (handle != null) {
        val iy = card.bottom + 6f * s
        drawLine(canvas, "philoi.app/$handle", cx, iy, lineH(invitePaint, 1.3f), invitePaint)
      }
    }

    private fun withAlpha(c: Int, a: Int) = Color.argb(a, Color.red(c), Color.green(c), Color.blue(c))
  }
}
