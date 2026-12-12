import AVFoundation
import CoreTransferable
import Foundation
import UIKit
import UniformTypeIdentifiers

/// Streams a picked video from `PhotosPickerItem` directly to a temporary file on disk
/// instead of loading a multi-hundred-MB `.mov` into memory.
struct PickedMovieFile: Transferable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(contentType: .movie) { movie in
            SentTransferredFile(movie.url)
        } importing: { received in
            let ext = received.file.pathExtension.isEmpty ? "mov" : received.file.pathExtension
            let dest = FileManager.default.temporaryDirectory
                .appendingPathComponent("quiet-pick-\(UUID().uuidString).\(ext)")
            if FileManager.default.fileExists(atPath: dest.path) {
                try? FileManager.default.removeItem(at: dest)
            }
            try FileManager.default.copyItem(at: received.file, to: dest)
            return Self(url: dest)
        }
    }
}

enum VideoCompressor {
    struct CompressedVideo {
        let data: Data
        let filename: String
        let byteSize: Int
        let thumbnail: UIImage?
    }

    enum CompressionError: LocalizedError {
        case exportSessionUnavailable
        case exportFailed(String)

        var errorDescription: String? {
            switch self {
            case .exportSessionUnavailable:
                return "Unable to prepare video export session."
            case .exportFailed(let reason):
                return "Video compression failed: \(reason)"
            }
        }
    }

    /// Transcodes an iPhone camera / screen-recording video (`.mov`/HEVC) into a compact,
    /// fast-start H.264 `.mp4` (540p) suitable for cross-platform playback and lightweight multi-device sync.
    static func compressToMP4(sourceURL: URL, preferredName: String = "recording") async throws -> CompressedVideo {
        let asset = AVURLAsset(url: sourceURL)
        let thumbnail = generateThumbnail(for: asset)

        let preset = await choosePreset(for: asset)
        guard let exporter = AVAssetExportSession(asset: asset, presetName: preset) else {
            throw CompressionError.exportSessionUnavailable
        }

        let outputURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("quiet-compressed-\(UUID().uuidString).mp4")
        defer { try? FileManager.default.removeItem(at: outputURL) }

        exporter.outputURL = outputURL
        exporter.outputFileType = .mp4
        exporter.shouldOptimizeForNetworkUse = true

        await exporter.export()

        switch exporter.status {
        case .completed:
            let data = try Data(contentsOf: outputURL)
            let stem = (preferredName as NSString).deletingPathExtension
            let cleanStem = stem.isEmpty ? "recording" : stem
            return CompressedVideo(
                data: data,
                filename: "\(cleanStem).mp4",
                byteSize: data.count,
                thumbnail: thumbnail
            )
        default:
            let reason = exporter.error?.localizedDescription ?? "status \(exporter.status.rawValue)"
            throw CompressionError.exportFailed(reason)
        }
    }

    static func formatByteSize(_ bytes: Int) -> String {
        guard bytes > 0 else { return "" }
        if bytes < 1024 { return "\(bytes) B" }
        if bytes < 1024 * 1024 {
            return String(format: "%.0f KB", Double(bytes) / 1024.0)
        }
        return String(format: "%.1f MB", Double(bytes) / (1024.0 * 1024.0))
    }

    private static func choosePreset(for asset: AVAsset) async -> String {
        let compatible = AVAssetExportSession.exportPresets(compatibleWith: asset)
        if compatible.contains(AVAssetExportPreset960x540) {
            return AVAssetExportPreset960x540
        }
        if compatible.contains(AVAssetExportPresetMediumQuality) {
            return AVAssetExportPresetMediumQuality
        }
        if compatible.contains(AVAssetExportPreset640x480) {
            return AVAssetExportPreset640x480
        }
        return AVAssetExportPresetPassthrough
    }

    private static func generateThumbnail(for asset: AVAsset) -> UIImage? {
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: 240, height: 240)
        if let cgImage = try? generator.copyCGImage(at: CMTime(seconds: 0.1, preferredTimescale: 600), actualTime: nil) {
            return UIImage(cgImage: cgImage)
        }
        return nil
    }
}

enum ImageCompressor {
    private static let maxDimension: CGFloat = 1600
    private static let jpegQuality: CGFloat = 0.65
    private static let minBytesToCompress = 200 * 1024 // 200 KB

    /// Resizes large photos to at most 1600px on the long edge and re-encodes as compact JPEG
    /// for lightweight multi-device sync. Preserves animated GIFs, SVGs, and already-tiny assets.
    static func compress(data: Data, originalExt: String) -> (data: Data, ext: String) {
        let ext = originalExt.lowercased()
        if ext == "gif" || ext == "svg" || data.count < minBytesToCompress {
            return (data, ext)
        }
        guard let image = UIImage(data: data) else {
            return (data, ext)
        }
        let targetImage: UIImage
        let size = image.size
        let longest = max(size.width, size.height)
        if longest > maxDimension, longest > 0 {
            let scale = maxDimension / longest
            let newSize = CGSize(width: floor(size.width * scale), height: floor(size.height * scale))
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1.0
            let renderer = UIGraphicsImageRenderer(size: newSize, format: format)
            targetImage = renderer.image { _ in
                image.draw(in: CGRect(origin: .zero, size: newSize))
            }
        } else {
            targetImage = image
        }
        guard let jpeg = targetImage.jpegData(compressionQuality: jpegQuality),
              jpeg.count < data.count else {
            return (data, ext)
        }
        return (jpeg, "jpg")
    }
}
