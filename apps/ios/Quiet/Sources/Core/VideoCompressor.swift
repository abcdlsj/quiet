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
    /// fast-start H.264 `.mp4` (720p) suitable for cross-platform playback and lightweight sync.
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
        if compatible.contains(AVAssetExportPreset1280x720) {
            return AVAssetExportPreset1280x720
        }
        if compatible.contains(AVAssetExportPresetMediumQuality) {
            return AVAssetExportPresetMediumQuality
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
