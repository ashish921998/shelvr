import ShelvrInbox
import UIKit
import UniformTypeIdentifiers

final class ShareViewController: UIViewController {
  private let copy = Copy()
  private let message = UILabel()
  private let save = UIButton(configuration: .filled())
  private let cancel = UIButton(configuration: .plain())
  private var providers: [NSItemProvider] {
    (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .shareBackground
    message.numberOfLines = 0
    message.textAlignment = .center
    message.font = .preferredFont(forTextStyle: .headline)
    message.text = copy("share.openToFinish")
    save.configuration?.title = copy("common.save")
    save.configuration?.baseBackgroundColor = UIColor(rgb: 0xE6A23C)
    save.configuration?.baseForegroundColor = UIColor(rgb: 0x2B2418)
    save.configuration?.cornerStyle = .capsule
    save.configuration?.buttonSize = .large
    save.addTarget(self, action: #selector(submit), for: .touchUpInside)
    cancel.configuration?.title = copy("common.cancel")
    cancel.configuration?.baseForegroundColor = .label
    cancel.configuration?.buttonSize = .large
    cancel.addTarget(self, action: #selector(close), for: .touchUpInside)
    let stack = UIStackView(arrangedSubviews: [message, save, cancel])
    stack.axis = .vertical
    stack.spacing = 15
    stack.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(stack)
    NSLayoutConstraint.activate([
      stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
      stack.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
      stack.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor)
    ])
    guard let inbox = ShareInbox.system() else {
      message.text = copy("share.itemFailure")
      save.isHidden = true
      return
    }
    if inbox.activeOwner == nil { message.text = copy("share.openToSignIn") }
  }

  @objc private func close() {
    extensionContext?.completeRequest(returningItems: nil)
  }

  @objc private func submit() {
    guard save.isEnabled, let inbox = ShareInbox.system() else { return }
    let owner = inbox.activeOwner
    save.isEnabled = false
    cancel.isEnabled = false
    message.text = copy("share.reading")
    Task {
      do {
        let stage = try inbox.stage(owner: owner)
        defer { try? FileManager.default.removeItem(at: stage) }
        var attachments: [ShareAttachment] = []
        for provider in providers {
          if let attachment = try await load(provider, inbox: inbox, stage: stage) { attachments.append(attachment) }
        }
        let payloads = ShareAttachment.payloads(attachments)
        try inbox.publish(payloads, in: stage)
        message.text = copy(owner == nil ? "share.queuedSignIn" : "share.queued")
        save.alpha = 0
        cancel.alpha = 0
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        UIAccessibility.post(notification: .announcement, argument: message.text)
        try? await Task.sleep(for: .seconds(UIAccessibility.isVoiceOverRunning ? 5 : 1.5))
        close()
      } catch ShareInboxError.ownerChanged {
        message.text = copy("share.itemFailure")
        save.isHidden = true
        cancel.isEnabled = true
      } catch {
        message.text = copy("share.itemFailure")
        save.isEnabled = true
        cancel.isEnabled = true
      }
    }
  }

  private func load(_ provider: NSItemProvider, inbox: ShareInbox, stage: URL) async throws -> ShareAttachment? {
    let offers = [UTType.url, .image, .plainText].filter { provider.hasItemConformingToTypeIdentifier($0.identifier) }
    return try await ShareAttachment.firstAvailable(offers) { type in
      if type == .image {
        let image = inbox.newImage(in: stage)
        try await loadImage(from: provider, into: image.file)
        return .payload(image.payload)
      }
      return try await ShareAttachment.loadLink(from: provider, type: type)
    }
  }

  private func loadImage(from provider: NSItemProvider, into file: URL) async throws {
    try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
      _ = provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, error in
        do {
          guard let url else { throw error ?? CocoaError(.fileReadCorruptFile) }
          try FileManager.default.copyItem(at: url, to: file)
          continuation.resume()
        } catch { continuation.resume(throwing: error) }
      }
    }
  }
}

private extension UIColor {
  static var shareBackground: UIColor { UIColor { $0.userInterfaceStyle == .dark ? UIColor(rgb: 0x171512) : UIColor(rgb: 0xF1EBE3) } }

  convenience init(rgb: UInt32) {
    self.init(red: CGFloat(rgb >> 16 & 0xFF) / 255, green: CGFloat(rgb >> 8 & 0xFF) / 255, blue: CGFloat(rgb & 0xFF) / 255, alpha: 1)
  }
}
