import ExpoModulesCore
import UIKit

// The Instagram Stories sticker hand-off (CODE_PROMPT story-share sticker, the Strava mechanic).
//
// Instagram's documented contract: put the sticker PNG on the general pasteboard under
// `com.instagram.sharedSticker.stickerImage`, then open `instagram-stories://share` with our
// Facebook App ID as `source_application`. Instagram reads the pasteboard, opens the Stories
// composer and drops the sticker in, draggable and resizable over whatever the person picks as the
// background. Without a registered App ID Instagram rejects the hand-off, which is why the JS side
// never calls this when the ID is unset.
//
// The two background colours are what the composer shows before a photo is chosen. They are the
// brand's deep purple rather than Instagram's default gradient, so the sticker reads as ours even
// on the frame where nothing else has been picked yet.
public class PhiloiStoryShareModule: Module {
  private static let storiesScheme = "instagram-stories://share"

  public func definition() -> ModuleDefinition {
    Name("PhiloiStoryShare")

    // Needs `instagram-stories` in LSApplicationQueriesSchemes (app.config.ts), or this is always
    // false — canOpenURL answers no for any scheme the app has not declared it will ask about.
    Function("isInstagramAvailable") { () -> Bool in
      guard let url = URL(string: Self.storiesScheme) else { return false }
      return UIApplication.shared.canOpenURL(url)
    }

    AsyncFunction("shareStickerToInstagram") { (fileUri: String, appId: String, topColor: String, bottomColor: String, promise: Promise) in
      let path = fileUri.hasPrefix("file://") ? String(fileUri.dropFirst("file://".count)) : fileUri
      guard let data = FileManager.default.contents(atPath: path) else {
        promise.resolve(false)
        return
      }
      guard
        let url = URL(string: "\(Self.storiesScheme)?source_application=\(appId)"),
        UIApplication.shared.canOpenURL(url)
      else {
        promise.resolve(false)
        return
      }
      let items: [[String: Any]] = [[
        "com.instagram.sharedSticker.stickerImage": data,
        "com.instagram.sharedSticker.backgroundTopColor": topColor,
        "com.instagram.sharedSticker.backgroundBottomColor": bottomColor,
      ]]
      // Five minutes, then the sticker leaves the person's clipboard on its own — it is a hand-off
      // to one app, not something that should still be pasteable into a chat tomorrow.
      UIPasteboard.general.setItems(items, options: [.expirationDate: Date().addingTimeInterval(300)])
      UIApplication.shared.open(url, options: [:]) { opened in
        promise.resolve(opened)
      }
    }.runOnQueue(.main)

    // SOUVENIRS §3/§5 · the whole Story frame. Same contract as the sticker, different pasteboard
    // key: `backgroundImage` fills the composer edge to edge, which is what a photo-led Afterglow
    // story or a weekly souvenir needs (a sticker would float a shrunken copy over a blank frame).
    AsyncFunction("shareBackgroundToInstagram") { (fileUri: String, appId: String, promise: Promise) in
      let path = fileUri.hasPrefix("file://") ? String(fileUri.dropFirst("file://".count)) : fileUri
      guard let data = FileManager.default.contents(atPath: path) else {
        promise.resolve(false)
        return
      }
      guard
        let url = URL(string: "\(Self.storiesScheme)?source_application=\(appId)"),
        UIApplication.shared.canOpenURL(url)
      else {
        promise.resolve(false)
        return
      }
      let items: [[String: Any]] = [["com.instagram.sharedSticker.backgroundImage": data]]
      UIPasteboard.general.setItems(items, options: [.expirationDate: Date().addingTimeInterval(300)])
      UIApplication.shared.open(url, options: [:]) { opened in
        promise.resolve(opened)
      }
    }.runOnQueue(.main)

    // SHARE-1 Part B · the student's own photo or video as the Story's BACKGROUND plus our sticker
    // as a movable STICKER, in one hand-off. Instagram's documented pasteboard contract takes
    // `backgroundImage` OR `backgroundVideo` alongside `stickerImage`; the sticker stays draggable
    // and resizable over the person's media inside Instagram. Either piece may be missing: no
    // background is the plain sticker hand-off, no sticker is the plain background hand-off.
    AsyncFunction("shareToInstagram") { (options: InstagramStoryOptions, promise: Promise) in
      var item: [String: Any] = [:]
      if let stickerUri = options.stickerUri {
        guard let data = FileManager.default.contents(atPath: Self.filePath(stickerUri)) else {
          promise.resolve(false)
          return
        }
        item["com.instagram.sharedSticker.stickerImage"] = data
      }
      if let backgroundUri = options.backgroundUri {
        guard let data = FileManager.default.contents(atPath: Self.filePath(backgroundUri)) else {
          promise.resolve(false)
          return
        }
        let key = options.backgroundIsVideo ? "com.instagram.sharedSticker.backgroundVideo" : "com.instagram.sharedSticker.backgroundImage"
        item[key] = data
      } else {
        item["com.instagram.sharedSticker.backgroundTopColor"] = options.topColor ?? "#1A1028"
        item["com.instagram.sharedSticker.backgroundBottomColor"] = options.bottomColor ?? "#07050C"
      }
      guard
        !item.isEmpty,
        let url = URL(string: "\(Self.storiesScheme)?source_application=\(options.appId)"),
        UIApplication.shared.canOpenURL(url)
      else {
        promise.resolve(false)
        return
      }
      UIPasteboard.general.setItems([item], options: [.expirationDate: Date().addingTimeInterval(300)])
      UIApplication.shared.open(url, options: [:]) { opened in
        promise.resolve(opened)
      }
    }.runOnQueue(.main)

    // ── SNAPCHAT · Creative Kit Lite ────────────────────────────────────────────────────────────
    // Snap froze the installable Creative Kit SDK on 2024-10-01 and points every integration at
    // the code-only "Lite" contract (github.com/Snapchat/creative-kit, CKLite.swift): no pod, the
    // same pasteboard-then-URL mechanic as Instagram above. Lite has no attachment-URL field, so the
    // link lives in the frame's philoi.app/username footer and in the caption text.

    // Needs `snapchat` in LSApplicationQueriesSchemes (app.config.ts), same as instagram-stories.
    Function("isSnapchatAvailable") { () -> Bool in
      guard let url = URL(string: Self.snapPreviewURL) else { return false }
      return UIApplication.shared.canOpenURL(url)
    }

    // Opens Snapchat's Preview screen with the image as the whole Snap. Resolves "unavailable" when
    // Snapchat is not installed or the file is unreadable, so share.ts falls back to the share sheet.
    // Lite reports nothing back once Snapchat is open, so a send and a back-out both read "shared".
    AsyncFunction("shareImageToSnapchat") { (fileUri: String, clientId: String, caption: String?, promise: Promise) in
      let path = fileUri.hasPrefix("file://") ? String(fileUri.dropFirst("file://".count)) : fileUri
      guard
        let data = FileManager.default.contents(atPath: path),
        var components = URLComponents(string: Self.snapPreviewURL),
        let probe = components.url,
        UIApplication.shared.canOpenURL(probe)
      else {
        promise.resolve("unavailable")
        return
      }
      var item: [String: Any] = [
        "com.snapchat.creativekit.clientID": clientId,
        "com.snapchat.creativekit.backgroundImage": data,
      ]
      if let caption = caption, !caption.isEmpty {
        // Snap caps captions at 250 characters.
        item["com.snapchat.creativekit.captionText"] = String(caption.prefix(250))
      }
      // Snapchat clears it on receipt; five minutes is the backstop, as in Snap's sample.
      UIPasteboard.general.setItems([item], options: [.expirationDate: Date().addingTimeInterval(300)])

      let info = Bundle.main.infoDictionary
      let appName = (info?["CFBundleDisplayName"] as? String) ?? (info?[kCFBundleNameKey as String] as? String) ?? "Philoi"
      components.queryItems = [
        // The change count lets Snapchat check the pasteboard wasn't swapped between set and open.
        URLQueryItem(name: "checkcount", value: String(format: "%ld", UIPasteboard.general.changeCount)),
        URLQueryItem(name: "clientId", value: clientId),
        URLQueryItem(name: "appDisplayName", value: appName),
      ]
      guard let url = components.url else {
        promise.resolve("unavailable")
        return
      }
      UIApplication.shared.open(url, options: [:]) { opened in
        promise.resolve(opened ? "shared" : "unavailable")
      }
    }.runOnQueue(.main)
  }

  private static let snapPreviewURL = "snapchat://creativekit/preview/1"

  private static func filePath(_ uri: String) -> String {
    return uri.hasPrefix("file://") ? String(uri.dropFirst("file://".count)) : uri
  }
}

/// SHARE-1 Part B · `shareToInstagram({ appId, stickerUri, backgroundUri, backgroundIsVideo })`.
struct InstagramStoryOptions: Record {
  @Field var appId: String = ""
  @Field var stickerUri: String? = nil
  @Field var backgroundUri: String? = nil
  @Field var backgroundIsVideo: Bool = false
  @Field var topColor: String? = nil
  @Field var bottomColor: String? = nil
}
