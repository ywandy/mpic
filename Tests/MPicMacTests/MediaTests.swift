import AVFoundation
import CoreGraphics
import Foundation
import ImageIO
import MPicCore
import Testing
import UniformTypeIdentifiers
@testable import MPicMac

struct MediaTests {
    @Test func decodesVideoThumbnailAndDuration() async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID()).mp4")
        defer { try? FileManager.default.removeItem(at: url) }
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 160, AVVideoHeightKey: 96
        ])
        let adapter = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: nil)
        writer.add(input)
        try #require(writer.startWriting())
        writer.startSession(atSourceTime: .zero)
        var buffer: CVPixelBuffer?
        try #require(CVPixelBufferCreate(nil, 160, 96, kCVPixelFormatType_32BGRA, nil, &buffer) == kCVReturnSuccess)
        let frame = try #require(buffer)
        try #require(adapter.append(frame, withPresentationTime: .zero))
        try #require(adapter.append(frame, withPresentationTime: CMTime(seconds: 0.5, preferredTimescale: 600)))
        input.markAsFinished()
        writer.endSession(atSourceTime: CMTime(seconds: 1, preferredTimescale: 600))
        await writer.finishWriting()
        try #require(writer.status == .completed)
        let video = try #require(MediaFile(url: url))
        let info = await MediaReader.info(for: video)
        #expect(info.dimensions == "160 × 96")
        #expect(info.duration == "0:01")
        #expect(await MediaReader().thumbnail(for: video) != nil)
    }

    @Test func readsRotatedJPEGWithEXIF() async throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID()).jpg")
        defer { try? FileManager.default.removeItem(at: file) }
        let context = try #require(CGContext(data: nil, width: 120, height: 60, bitsPerComponent: 8,
            bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        let image = try #require(context.makeImage())
        let destination = try #require(CGImageDestinationCreateWithURL(file as CFURL, UTType.jpeg.identifier as CFString, 1, nil))
        let tags: [CFString: Any] = [
            kCGImagePropertyOrientation: 6,
            kCGImagePropertyTIFFDictionary: [kCGImagePropertyTIFFModel: "Test Camera"],
            kCGImagePropertyExifDictionary: [
                kCGImagePropertyExifLensModel: "50 mm Prime", kCGImagePropertyExifFNumber: 2.8,
                kCGImagePropertyExifExposureTime: 0.008, kCGImagePropertyExifISOSpeedRatings: [200],
                kCGImagePropertyExifFocalLength: 50, kCGImagePropertyExifDateTimeOriginal: "2025:04:10 10:15:30"
            ] as [CFString: Any]
        ]
        CGImageDestinationAddImage(destination, image, tags as CFDictionary)
        #expect(CGImageDestinationFinalize(destination))
        let photo = try #require(MediaFile(url: file))
        let info = await MediaReader.info(for: photo)
        #expect(info.dimensions == "60 × 120")
        #expect(info.camera == "Test Camera")
        #expect(info.lens == "50 mm Prime")
        #expect(info.shutter == "1/125 s")
        #expect(info.aperture == "ƒ/2.8")
        #expect(info.focalLength == "50 mm")
        #expect(info.iso == "200")
        #expect(info.taken == "2025-04-10 10:15:30")
        let preview = try #require(await MediaReader().thumbnail(for: photo))
        #expect(preview.width * 2 == preview.height)
    }

    @Test func invalidImageHasNoPreviewOrInventedMetadata() async throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID()).jpg")
        try Data("not a photo".utf8).write(to: file)
        defer { try? FileManager.default.removeItem(at: file) }
        let photo = try #require(MediaFile(url: file))
        let reader = MediaReader()
        #expect(await reader.thumbnail(for: photo) == nil)
        let info = await MediaReader.info(for: photo)
        #expect(info.camera == nil && info.dimensions == nil && info.iso == nil)
    }
}
