import ImageIO
import UIKit

enum TripCoverImage {
  static func jpeg(_ data: Data) -> Data? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
    for size in [640, 400, 240] {
      let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: size]
      if let thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
        let jpeg = UIImage(cgImage: thumbnail).jpegData(compressionQuality: 0.68), jpeg.count <= 72_000 { return jpeg }
    }
    return nil
  }
}
