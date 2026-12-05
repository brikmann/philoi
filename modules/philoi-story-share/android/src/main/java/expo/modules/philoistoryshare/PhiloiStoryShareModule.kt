package expo.modules.philoistoryshare

import android.app.PendingIntent
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.content.FileProvider
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

/**
 * A FileProvider of our own, subclassed rather than declared as androidx.core.content.FileProvider:
 * expo-sharing, expo-image-picker and friends each declare that same class name in their manifests,
 * and two <provider> entries with one android:name fail the manifest merge. The subclass is a
 * distinct component with its own authority and its own paths file.
 */
class StoryShareFileProvider : FileProvider()

// The Instagram Stories sticker hand-off (CODE_PROMPT story-share sticker). Instagram's documented
// Android contract: an ADD_TO_STORY intent carrying the sticker as `interactive_asset_uri` (a
// content:// URI Instagram has been granted read on) and our Facebook App ID as
// `source_application`. Instagram opens the Stories composer with the sticker placed over a
// background the person picks.
class PhiloiStoryShareModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("No react context")

  override fun definition() = ModuleDefinition {
    Name("PhiloiStoryShare")

    Function("isInstagramAvailable") {
      storiesIntent("").resolveActivity(context.packageManager) != null
    }

    AsyncFunction("shareStickerToInstagram") { fileUri: String, appId: String, topColor: String, bottomColor: String ->
      val activity = appContext.currentActivity ?: return@AsyncFunction false
      val source = File(Uri.parse(fileUri).path ?: return@AsyncFunction false)
      if (!source.exists()) return@AsyncFunction false

      // Copied into the one directory story_share_paths.xml exposes, so the provider never has to
      // expose the whole cache dir that view-shot happens to write into.
      val dir = File(context.cacheDir, "story-share").apply { mkdirs() }
      val sticker = File(dir, "sticker.png")
      source.copyTo(sticker, overwrite = true)
      val uri = FileProvider.getUriForFile(context, "${context.packageName}.philoistoryshare", sticker)

      val intent = storiesIntent(appId).apply {
        putExtra("interactive_asset_uri", uri)
        putExtra("top_background_color", topColor)
        putExtra("bottom_background_color", bottomColor)
      }
      if (intent.resolveActivity(activity.packageManager) == null) return@AsyncFunction false
      activity.grantUriPermission(INSTAGRAM_PACKAGE, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
      activity.startActivity(intent)
      true
    }

    // SOUVENIRS §3/§5 · the whole Story frame. Instagram's background contract is the intent's own
    // data URI (setDataAndType) instead of `interactive_asset_uri`: the image fills the composer edge
    // to edge rather than floating as a sticker. Same private provider directory, separate file name
    // so a sticker share and a background share in quick succession never overwrite each other.
    AsyncFunction("shareBackgroundToInstagram") { fileUri: String, appId: String ->
      val activity = appContext.currentActivity ?: return@AsyncFunction false
      val source = File(Uri.parse(fileUri).path ?: return@AsyncFunction false)
      if (!source.exists()) return@AsyncFunction false

      val dir = File(context.cacheDir, "story-share").apply { mkdirs() }
      val background = File(dir, "background.png")
      source.copyTo(background, overwrite = true)
      val uri = FileProvider.getUriForFile(context, "${context.packageName}.philoistoryshare", background)

      val intent = storiesIntent(appId).apply { setDataAndType(uri, "image/png") }
      if (intent.resolveActivity(activity.packageManager) == null) return@AsyncFunction false
      activity.grantUriPermission(INSTAGRAM_PACKAGE, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
      activity.startActivity(intent)
      true
    }

    // ── SNAPCHAT · Creative Kit Lite ────────────────────────────────────────────────────────────
    // Snap froze the installable Creative Kit SDK on 2024-10-01; this is the code-only contract
    // from github.com/Snapchat/creative-kit (CKLite.kt): an ACTION_SEND to com.snapchat.android
    // whose data is snapchat://creativekit/preview, the image as EXTRA_STREAM, our Snap Kit client
    // id as CLIENT_ID. Lite has no attachment-URL extra; the link is in the footer and the caption.

    Function("isSnapchatAvailable") {
      snapIntent("").resolveActivity(context.packageManager) != null
    }

    // Resolves "unavailable" when Snapchat is missing or the file is gone (share.ts then opens the
    // share sheet). Lite reports nothing back once Snapchat is open, so a send and a back-out both
    // read "shared".
    AsyncFunction("shareImageToSnapchat") { fileUri: String, clientId: String, caption: String? ->
      val activity = appContext.currentActivity ?: return@AsyncFunction "unavailable"
      val source = File(Uri.parse(fileUri).path ?: return@AsyncFunction "unavailable")
      if (!source.exists()) return@AsyncFunction "unavailable"

      // Its own file name in the provider directory, for the same reason as background.png.
      val dir = File(context.cacheDir, "story-share").apply { mkdirs() }
      val snap = File(dir, "snap.png")
      source.copyTo(snap, overwrite = true)
      val uri = FileProvider.getUriForFile(context, "${context.packageName}.philoistoryshare", snap)

      val intent = snapIntent(clientId).apply {
        putExtra(Intent.EXTRA_STREAM, uri)
        // The intent's data is the snapchat:// route, so the content URI rides in ClipData, which
        // is what FLAG_GRANT_READ_URI_PERMISSION applies to.
        clipData = ClipData.newRawUri("snap", uri)
        if (!caption.isNullOrEmpty()) putExtra("captionText", caption.take(250))
        putExtra(
          "RESULT_INTENT",
          PendingIntent.getActivity(
            context,
            SNAP_REQUEST_CODE,
            Intent(),
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_IMMUTABLE else PendingIntent.FLAG_ONE_SHOT,
          ),
        )
      }
      if (intent.resolveActivity(activity.packageManager) == null) return@AsyncFunction "unavailable"
      activity.grantUriPermission(SNAPCHAT_PACKAGE, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
      activity.startActivity(intent)
      "shared"
    }
  }

  private fun snapIntent(clientId: String) = Intent(Intent.ACTION_SEND).apply {
    setPackage(SNAPCHAT_PACKAGE)
    setDataAndType(Uri.parse("snapchat://creativekit/preview"), "image/*")
    putExtra("CLIENT_ID", clientId)
    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_GRANT_READ_URI_PERMISSION)
  }

  private fun storiesIntent(appId: String) = Intent("com.instagram.share.ADD_TO_STORY").apply {
    setType("image/png")
    setPackage(INSTAGRAM_PACKAGE)
    putExtra("source_application", appId)
    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
  }

  private companion object {
    const val INSTAGRAM_PACKAGE = "com.instagram.android"
    const val SNAPCHAT_PACKAGE = "com.snapchat.android"
    const val SNAP_REQUEST_CODE = 0x5A9
  }
}
