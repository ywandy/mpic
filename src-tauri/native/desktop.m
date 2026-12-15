#import <AppKit/AppKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#include <sys/attr.h>

bool mpic_volume(const char *path, unsigned char *uuid) {
    struct attrlist attributes = { .bitmapcount = ATTR_BIT_MAP_COUNT, .volattr = ATTR_VOL_INFO | ATTR_VOL_UUID };
    struct { uint32_t length; uuid_t value; } result;
    if (getattrlist(path, &attributes, &result, sizeof(result), 0) != 0 || result.length < sizeof(result)) return false;
    memcpy(uuid, result.value, sizeof(uuid_t));
    return true;
}

int mpic_set_default(const char *suffix) {
    @autoreleasepool {
        UTType *type = [UTType typeWithFilenameExtension:[NSString stringWithUTF8String:suffix]];
        if (!type || ![NSBundle.mainBundle.bundleURL.pathExtension isEqualToString:@"app"]) return 1;
        dispatch_semaphore_t done = dispatch_semaphore_create(0);
        __block int status = 1;
        dispatch_async(dispatch_get_main_queue(), ^{
            [NSWorkspace.sharedWorkspace setDefaultApplicationAtURL:NSBundle.mainBundle.bundleURL
                toOpenContentType:type completionHandler:^(NSError *error) {
                    status = error ? (error.code == NSUserCancelledError ? 2 : 1) : 0;
                    dispatch_semaphore_signal(done);
                }];
        });
        if (dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 120 * NSEC_PER_SEC))) return 1;
        return status;
    }
}

@interface MPicDragSource : NSObject <NSDraggingSource>
@end
@implementation MPicDragSource
- (NSDragOperation)draggingSession:(NSDraggingSession *)session sourceOperationMaskForDraggingContext:(NSDraggingContext)context {
    return NSDragOperationCopy;
}
@end

bool mpic_drag(const char *paths) {
    @autoreleasepool {
        NSView *view = NSApp.keyWindow.contentView;
        NSEvent *event = NSApp.currentEvent;
        if (!view || !event) return false;
        NSArray *files = [NSJSONSerialization JSONObjectWithData:[NSData dataWithBytes:paths length:strlen(paths)] options:0 error:nil];
        NSMutableArray *items = [NSMutableArray array];
        NSPoint point = [view convertPoint:event.locationInWindow fromView:nil];
        for (NSString *file in files) {
            NSDraggingItem *item = [[NSDraggingItem alloc] initWithPasteboardWriter:[NSURL fileURLWithPath:file]];
            [item setDraggingFrame:NSMakeRect(point.x - 16, point.y - 16, 32, 32) contents:[NSWorkspace.sharedWorkspace iconForFile:file]];
            [items addObject:item];
        }
        if (!items.count) return false;
        static MPicDragSource *source;
        if (!source) source = [MPicDragSource new];
        @try {
            [view beginDraggingSessionWithItems:items event:event source:source];
            return true;
        } @catch (NSException *exception) { return false; }
    }
}
