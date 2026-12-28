#import <AVFoundation/AVFoundation.h>
#import <ImageIO/ImageIO.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

static NSData *encode(CGImageRef image, BOOL original, BOOL opaqueSource) {
    CGImageAlphaInfo alpha = CGImageGetAlphaInfo(image);
    BOOL opaque = opaqueSource || alpha == kCGImageAlphaNone || alpha == kCGImageAlphaNoneSkipFirst ||
                  alpha == kCGImageAlphaNoneSkipLast;
    UTType *type = opaque && !original ? UTTypeJPEG : UTTypePNG;
    NSMutableData *data = [NSMutableData data];
    CGImageDestinationRef destination = CGImageDestinationCreateWithData(
        (__bridge CFMutableDataRef)data, (__bridge CFStringRef)type.identifier, 1, NULL);
    if (!destination) return nil;
    NSDictionary *options = opaque && !original ? @{
        (__bridge NSString *)kCGImageDestinationLossyCompressionQuality: @0.88
    } : nil;
    CGImageDestinationAddImage(destination, image, (__bridge CFDictionaryRef)options);
    BOOL success = CGImageDestinationFinalize(destination);
    CFRelease(destination);
    return success ? data : nil;
}

static void readExif(NSDictionary *properties, NSMutableDictionary *info) {
    NSDictionary *tiff = properties[(__bridge NSString *)kCGImagePropertyTIFFDictionary];
    NSDictionary *exif = properties[(__bridge NSString *)kCGImagePropertyExifDictionary];
    info[@"camera"] = tiff[(__bridge NSString *)kCGImagePropertyTIFFModel] ?:
                      tiff[(__bridge NSString *)kCGImagePropertyTIFFMake];
    info[@"lens"] = exif[(__bridge NSString *)kCGImagePropertyExifLensModel];
    info[@"taken"] = exif[(__bridge NSString *)kCGImagePropertyExifDateTimeOriginal];
    id iso = exif[(__bridge NSString *)kCGImagePropertyExifISOSpeedRatings];
    info[@"iso"] = [iso isKindOfClass:NSArray.class] ? [iso firstObject] : iso;
    info[@"shutter"] = exif[(__bridge NSString *)kCGImagePropertyExifExposureTime];
    info[@"aperture"] = exif[(__bridge NSString *)kCGImagePropertyExifFNumber];
    info[@"focalLength"] = exif[(__bridge NSString *)kCGImagePropertyExifFocalLength];
}

int mpic_media(const char *path, bool infoOnly, uint32_t limit, uint64_t maxPixels,
               void *context, void (*receive)(void *, const uint8_t *, size_t)) {
    @autoreleasepool {
        @try {
            NSURL *url = [NSURL fileURLWithFileSystemRepresentation:path isDirectory:NO relativeToURL:nil];
            AVURLAsset *asset = nil;
            id source = nil;
            size_t index = 0;
            BOOL opaqueSource = NO;
            CGSize size;
            NSMutableDictionary *info = [NSMutableDictionary dictionary];
            if ([@[@"mp4", @"mpg4", @"mov", @"qt", @"m4v"] containsObject:url.pathExtension.lowercaseString]) {
                asset = [AVURLAsset URLAssetWithURL:url options:@{
                    AVURLAssetReferenceRestrictionsKey: @(AVAssetReferenceRestrictionForbidAll)
                }];
                dispatch_semaphore_t loaded = dispatch_semaphore_create(0);
                __block AVAssetTrack *track = nil;
                [asset loadTracksWithMediaType:AVMediaTypeVideo completionHandler:^(NSArray<AVAssetTrack *> *tracks, NSError *error) {
                    if (!error) track = tracks.firstObject;
                    dispatch_semaphore_signal(loaded);
                }];
                if (dispatch_semaphore_wait(loaded, dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_SEC))) return 1;
                if (!track) return 1;
                CGRect frame = CGRectApplyAffineTransform((CGRect){CGPointZero, track.naturalSize}, track.preferredTransform);
                size = CGSizeMake(round(frame.size.width), round(frame.size.height));
                if (infoOnly) {
                    double seconds = CMTimeGetSeconds(asset.duration);
                    if (isfinite(seconds) && seconds >= 0) info[@"duration"] = @(seconds);
                }
            } else {
                source = CFBridgingRelease(CGImageSourceCreateWithURL((__bridge CFURLRef)url, NULL));
                if (!source) return 1;
                CGImageSourceRef reader = (__bridge CGImageSourceRef)source;
                index = CGImageSourceGetPrimaryImageIndex(reader);
                NSDictionary *properties = CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(reader, index, NULL));
                NSString *type = (__bridge NSString *)CGImageSourceGetType(reader);
                opaqueSource = [type isEqualToString:UTTypeHEIC.identifier] &&
                               ![properties[(__bridge NSString *)kCGImagePropertyHasAlpha] boolValue];
                NSInteger orientation = [properties[(__bridge NSString *)kCGImagePropertyOrientation] integerValue];
                double width = [properties[(__bridge NSString *)kCGImagePropertyPixelWidth] doubleValue];
                double height = [properties[(__bridge NSString *)kCGImagePropertyPixelHeight] doubleValue];
                size = orientation >= 5 && orientation <= 8 ? CGSizeMake(height, width) : CGSizeMake(width, height);
                if (infoOnly) readExif(properties, info);
            }
            if (!(size.width > 0 && size.height > 0 && size.width <= UINT32_MAX && size.height <= UINT32_MAX)) return 1;
            NSData *data;
            if (infoOnly) {
                info[@"width"] = @(size.width);
                info[@"height"] = @(size.height);
                data = [NSJSONSerialization dataWithJSONObject:info options:0 error:nil];
            } else {
                double longest = MAX(size.width, size.height);
                double edge = limit ? MIN(limit, longest) : longest;
                double scale = edge / longest;
                if (longest > 131072 || size.width * size.height > 256 * 1024 * 1024 ||
                    ceil(size.width * scale) * ceil(size.height * scale) > maxPixels) return 2;
                CGImageRef image;
                if (asset) {
                    AVAssetImageGenerator *generator = [AVAssetImageGenerator assetImageGeneratorWithAsset:asset];
                    generator.appliesPreferredTrackTransform = YES;
                    generator.maximumSize = CGSizeMake(edge, edge);
                    dispatch_semaphore_t ready = dispatch_semaphore_create(0);
                    __block id thumbnail = nil;
                    [generator generateCGImageAsynchronouslyForTime:kCMTimeZero completionHandler:^(CGImageRef frame, CMTime __unused time, NSError *error) {
                        if (!error) thumbnail = (__bridge id)frame;
                        dispatch_semaphore_signal(ready);
                    }];
                    if (dispatch_semaphore_wait(ready, dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_SEC))) {
                        [generator cancelAllCGImageGeneration];
                        return 1;
                    }
                    image = thumbnail ? CGImageRetain((__bridge CGImageRef)thumbnail) : NULL;
                } else {
                    NSDictionary *options = @{
                        (__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways: @YES,
                        (__bridge NSString *)kCGImageSourceCreateThumbnailWithTransform: @YES,
                        (__bridge NSString *)kCGImageSourceShouldCacheImmediately: @YES,
                        (__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize: @(edge)
                    };
                    image = CGImageSourceCreateThumbnailAtIndex((__bridge CGImageSourceRef)source, index,
                                                                (__bridge CFDictionaryRef)options);
                }
                if (!image) return 1;
                @try {
                    size_t width = CGImageGetWidth(image), height = CGImageGetHeight(image);
                    if (MAX(width, height) > edge || (!limit && (width != size.width || height != size.height))) return 1;
                    data = encode(image, !limit, opaqueSource);
                } @finally {
                    CGImageRelease(image);
                }
            }
            if (!data.length) return 1;
            receive(context, data.bytes, data.length);
            return 0;
        } @catch (NSException *exception) {
            return 1;
        }
    }
}

// Called on the viewer decode worker. Rust owns the destination for the whole call.
bool mpic_decode_rgba(const char *path, uint32_t width, uint32_t height, uint8_t *pixels) {
    @autoreleasepool {
        @try {
            NSURL *url = [NSURL fileURLWithFileSystemRepresentation:path isDirectory:NO relativeToURL:nil];
            id source = CFBridgingRelease(CGImageSourceCreateWithURL((__bridge CFURLRef)url, NULL));
            if (!source) return false;
            CGImageSourceRef reader = (__bridge CGImageSourceRef)source;
            size_t index = CGImageSourceGetPrimaryImageIndex(reader);
            NSDictionary *options = @{
                (__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways: @YES,
                (__bridge NSString *)kCGImageSourceCreateThumbnailWithTransform: @YES,
                (__bridge NSString *)kCGImageSourceShouldCacheImmediately: @NO,
                (__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize: @(MAX(width, height))
            };
            CGImageRef image = CGImageSourceCreateThumbnailAtIndex(reader, index, (__bridge CFDictionaryRef)options);
            if (!image) return false;
            CGContextRef context = NULL;
            @try {
                if (CGImageGetWidth(image) != width || CGImageGetHeight(image) != height) return false;
                CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
                if (!space) return false;
                context = CGBitmapContextCreate(pixels, width, height, 8, width * 4, space,
                    kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
                CGColorSpaceRelease(space);
                if (!context) return false;
                CGContextSetBlendMode(context, kCGBlendModeCopy);
                CGContextDrawImage(context, CGRectMake(0, 0, width, height), image);
                return true;
            } @finally {
                if (context) CGContextRelease(context);
                CGImageRelease(image);
            }
        } @catch (NSException *exception) {
            return false;
        }
    }
}
