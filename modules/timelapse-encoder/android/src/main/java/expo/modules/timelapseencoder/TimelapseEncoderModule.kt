package expo.modules.timelapseencoder

import android.app.KeyguardManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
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

// TL-1 · the timelapse encoder. JS hands over the frame list (already chosen and ordered,
// duplicates included — src/lib/timelapse/frames.ts); this writes an H.264 MP4 through
// MediaCodec + MediaMuxer. Only a video track is ever added to the muxer, so the file has no sound.
//
// Frames are drawn onto the encoder's input Surface with lockHardwareCanvas (API 23+; the app's
// minSdk is 26). A Surface stamps buffers with the wall clock, which is meaningless for a
// timelapse, so every output sample is re-timed to index / fps before it is muxed. AVC encoders
// configured like this emit no B-frames, so output order == input order and the re-timing holds.

class EncodeOptions : Record {
  @Field val frames: List<String> = emptyList()
  @Field val output: String = ""
  @Field val width: Int = 1080
  @Field val height: Int = 1920
  @Field val fps: Int = 30
  @Field val bitrate: Int = 6_000_000
  @Field val overlay: String? = null
}

class TimelapseEncodeException(message: String) : CodedException("ERR_TIMELAPSE_ENCODE", message, null)

class TimelapseEncoderModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("TimelapseEncoder")

    AsyncFunction("encode") { options: EncodeOptions ->
      try {
        encode(options)
      } catch (e: TimelapseEncodeException) {
        throw e
      } catch (e: Throwable) {
        throw TimelapseEncodeException(e.message ?: e.toString())
      }
    }

    // True = the screen is on and unlocked. Read the instant the app backgrounds: a timer-only
    // lock-in keeps counting through a locked phone but pauses on an app switch (TL-1 §3).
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

  private fun decode(p: String, targetW: Int, targetH: Int): Bitmap {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(p, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw TimelapseEncodeException("Could not read frame $p")
    var sample = 1
    while (bounds.outWidth / (sample * 2) >= targetW / 2 && bounds.outHeight / (sample * 2) >= targetH / 2) sample *= 2
    val bmp = BitmapFactory.decodeFile(p, BitmapFactory.Options().apply { inSampleSize = sample })
      ?: throw TimelapseEncodeException("Could not read frame $p")
    val rotation = try {
      when (ExifInterface(p).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
        ExifInterface.ORIENTATION_ROTATE_90 -> 90f
        ExifInterface.ORIENTATION_ROTATE_180 -> 180f
        ExifInterface.ORIENTATION_ROTATE_270 -> 270f
        else -> 0f
      }
    } catch (_: Exception) {
      0f
    }
    if (rotation == 0f) return bmp
    val m = Matrix().apply { postRotate(rotation) }
    val rotated = Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, m, true)
    if (rotated !== bmp) bmp.recycle()
    return rotated
  }

  private fun encode(o: EncodeOptions): Map<String, Any> {
    if (o.frames.isEmpty()) throw TimelapseEncodeException("No frames to encode.")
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

    val overlay: Bitmap? = o.overlay?.let { BitmapFactory.decodeFile(path(it)) }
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

    try {
      var lastPath: String? = null
      var last: Bitmap? = null
      for ((i, uri) in o.frames.withIndex()) {
        val p = path(uri)
        val cached = last
        val bmp: Bitmap
        if (p == lastPath && cached != null) {
          bmp = cached
        } else {
          cached?.recycle()
          bmp = decode(p, w, h)
          last = bmp
          lastPath = p
        }
        val canvas = surface.lockHardwareCanvas()
        try {
          canvas.drawColor(Color.BLACK)
          val scale = maxOf(w.toFloat() / bmp.width, h.toFloat() / bmp.height)
          val dw = bmp.width * scale
          val dh = bmp.height * scale
          canvas.drawBitmap(bmp, null, RectF((w - dw) / 2f, (h - dh) / 2f, (w + dw) / 2f, (h + dh) / 2f), paint)
          if (overlay != null) canvas.drawBitmap(overlay, null, RectF(0f, 0f, w.toFloat(), h.toFloat()), paint)
        } finally {
          surface.unlockCanvasAndPost(canvas)
        }
        // Keep the encoder close behind: a Surface producer that races far ahead can have frames
        // dropped, and a dropped frame here is a shorter clip.
        var spins = 0
        while (i + 1 - written > 3 && spins < 200) {
          drain(false, 10_000)
          spins++
        }
      }
      last?.recycle()
      codec.signalEndOfInputStream()
      var guard = 0
      while (!drain(true, 10_000) && guard < 1000) guard++
    } finally {
      try { codec.stop() } catch (_: Exception) {}
      codec.release()
      surface.release()
      if (muxing) try { muxer.stop() } catch (_: Exception) {}
      muxer.release()
      overlay?.recycle()
    }

    return mapOf(
      "uri" to Uri.fromFile(outFile).toString(),
      "bytes" to outFile.length().toDouble(),
      "durationMs" to (written * 1000.0 / fps),
    )
  }
}
