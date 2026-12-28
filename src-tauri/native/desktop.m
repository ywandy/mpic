#import <AppKit/AppKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <WebKit/WebKit.h>
#include <sys/attr.h>

static NSString *layout_sidebar(NSView *content) {
    for (NSView *effect in content.subviews) {
        BOOL glass = [effect isKindOfClass:NSClassFromString(@"NSGlassEffectView")];
        BOOL sidebar = [effect isKindOfClass:NSVisualEffectView.class] &&
            ((NSVisualEffectView *)effect).material == NSVisualEffectMaterialSidebar;
        if (!glass && !sidebar) continue;
        effect.autoresizingMask = NSViewHeightSizable | NSViewMaxXMargin;
        effect.frame = NSMakeRect(8, 8, 201, NSHeight(content.bounds) - 16);
        return glass ? @"liquidGlassRegular" : @"sidebar";
    }
    return @"";
}

void mpic_apply_material(void *view) {
    WKWebView *web = (__bridge WKWebView *)view;
    NSString *sidebar = layout_sidebar(web.window.contentView);
    NSWorkspace *workspace = NSWorkspace.sharedWorkspace;
    BOOL solid = workspace.accessibilityDisplayShouldReduceTransparency || workspace.accessibilityDisplayShouldIncreaseContrast;
    [web callAsyncJavaScript:@"const root = document.documentElement.dataset; root.macMaterial = material;"
                               "if (sidebar) root.macSidebar = sidebar; else delete root.macSidebar"
                   arguments:@{@"material": solid ? @"solid" : @"glass", @"sidebar": sidebar}
                     inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
}

static void on_close(NSWindow *window, void (^cleanup)(void)) {
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    __block id token = [center addObserverForName:NSWindowWillCloseNotification object:window queue:nil usingBlock:^(__unused NSNotification *note) {
        cleanup();
        [NSNotificationCenter.defaultCenter removeObserver:token];
        token = nil;
    }];
}

void mpic_watch_material(void *view) {
    __weak WKWebView *target = (__bridge WKWebView *)view;
    id token = [NSWorkspace.sharedWorkspace.notificationCenter addObserverForName:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification
        object:nil queue:NSOperationQueue.mainQueue usingBlock:^(__unused NSNotification *notification) {
            mpic_apply_material((__bridge void *)target);
        }];
    on_close(target.window, ^{ [NSWorkspace.sharedWorkspace.notificationCenter removeObserver:token]; });
}

void mpic_trackpad(void *view) {
    __weak WKWebView *target = (__bridge WKWebView *)view;
    target.allowedTouchTypes |= NSTouchTypeMaskIndirect;
    __block NSPoint start;
    __block BOOL tracking = NO, fired = NO, lastTrackpad = NO;
    __block NSTimeInterval lastScroll = 0;
    id monitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskGesture | NSEventMaskScrollWheel handler:^NSEvent *(NSEvent *event) {
        WKWebView *web = target;
        if (!web.window.isKeyWindow || (event.window && event.window != web.window)) return event;
        if (event.type == NSEventTypeScrollWheel) {
            BOOL trackpad = event.phase != NSEventPhaseNone || event.momentumPhase != NSEventPhaseNone;
            if (trackpad != lastTrackpad || (!trackpad && event.timestamp - lastScroll > 0.25) || event.phase == NSEventPhaseBegan) {
                [web callAsyncJavaScript:@"window.dispatchEvent(new CustomEvent('mpic-scroll-start',{detail:trackpad}))"
                               arguments:@{@"trackpad": @(trackpad)} inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
            }
            lastTrackpad = trackpad;
            lastScroll = event.timestamp;
            return event;
        }
        NSSet<NSTouch *> *touches = [event touchesMatchingPhase:NSTouchPhaseTouching inView:nil];
        if (touches.count != 3) {
            tracking = NO;
            if (touches.count < 2) fired = NO;
            if (touches.count > 3) fired = YES;
            return event;
        }
        if (fired) return event;
        NSPoint center = NSZeroPoint;
        for (NSTouch *touch in touches) {
            if (touch.type != NSTouchTypeIndirect || touch.isResting) return event;
            center.x += touch.normalizedPosition.x / 3;
            center.y += touch.normalizedPosition.y / 3;
        }
        if (!tracking) {
            tracking = YES;
            start = center;
            return event;
        }
        CGFloat horizontal = center.x - start.x, vertical = center.y - start.y;
        NSString *direction;
        if (fabs(horizontal) >= 0.08 && fabs(horizontal) > fabs(vertical) * 1.4)
            direction = horizontal < 0 ? @"left" : @"right";
        else if (fabs(vertical) >= 0.10 && fabs(vertical) > fabs(horizontal) * 1.4)
            direction = vertical > 0 ? @"up" : @"down";
        else return event;

        fired = YES;
        NSPoint point = [web convertPoint:web.window.mouseLocationOutsideOfEventStream fromView:nil];
        if (!web.isFlipped) point.y = NSHeight(web.bounds) - point.y;
        [web callAsyncJavaScript:@"document.elementFromPoint(clientX,clientY)?.dispatchEvent(new CustomEvent('mpic-swipe',"
                                    "{bubbles:true,detail:{direction,clientX,clientY}}))"
                       arguments:@{@"direction": direction, @"clientX": @(point.x), @"clientY": @(point.y)}
                         inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
        return event;
    }];
    on_close(target.window, ^{ [NSEvent removeMonitor:monitor]; });
}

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

static NSString *mpic_shell_path(NSString *path) {
    NSString *escaped = [path stringByReplacingOccurrencesOfString:@"'" withString:@"'\\''"];
    return [NSString stringWithFormat:@"'%@'", escaped];
}

bool mpic_copy_files_with_text(const char *paths) {
    @autoreleasepool {
        NSData *data = [NSData dataWithBytes:paths length:strlen(paths)];
        NSArray *files = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
        if (![files isKindOfClass:NSArray.class] || !files.count) return false;

        NSMutableArray *urls = [NSMutableArray arrayWithCapacity:files.count];
        NSMutableString *text = [NSMutableString string];
        for (id value in files) {
            if (![value isKindOfClass:NSString.class]) return false;
            NSString *path = (NSString *)value;
            [urls addObject:[NSURL fileURLWithPath:path]];
            if (text.length) [text appendString:@" "];
            [text appendString:mpic_shell_path(path)];
        }

        NSPasteboard *pasteboard = NSPasteboard.generalPasteboard;
        [pasteboard clearContents];
        if (![pasteboard writeObjects:urls]) return false;
        return [pasteboard setString:text forType:NSPasteboardTypeString];
    }
}

int mpic_trash(const char *path, bool restore, char *message, size_t size) {
    @autoreleasepool {
        NSFileManager *manager = NSFileManager.defaultManager;
        NSURL *file = [NSURL fileURLWithFileSystemRepresentation:path isDirectory:NO relativeToURL:nil];
        NSError *error = nil;
        NSNumber *local = nil, *readOnly = nil;
        NSURL *destination = nil;
        BOOL allowed = [file getResourceValue:&local forKey:NSURLVolumeIsLocalKey error:&error]
            && local.boolValue
            && [file getResourceValue:&readOnly forKey:NSURLVolumeIsReadOnlyKey error:&error]
            && readOnly && !readOnly.boolValue
            && [manager isDeletableFileAtPath:file.path];
        BOOL ok = allowed && [manager trashItemAtURL:file resultingItemURL:&destination error:&error];
        if (ok && !destination) return 3;
        if (ok && restore) {
            // Only the opt-in test supplies a fresh sample for a round trip.
            ok = destination && [manager fileExistsAtPath:destination.path]
                && ![manager fileExistsAtPath:file.path]
                && [manager moveItemAtURL:destination toURL:file error:&error];
        }
        if (!ok) {
            NSString *reason = error.localizedDescription ?: @"位置不支持废纸篓或没有权限";
            snprintf(message, size, "%s", reason.UTF8String);
        }
        if (!allowed) return 1;
        return ok ? 0 : 2;
    }
}

#import <QuartzCore/CAMetalLayer.h>

@interface MPicPhotoView : NSView
@end
@implementation MPicPhotoView
- (CALayer *)makeBackingLayer { return [CAMetalLayer layer]; }
- (NSView *)hitTest:(NSPoint)point { return nil; }
- (BOOL)acceptsFirstResponder { return NO; }
@end

void *mpic_photo_layer(void *view) {
    WKWebView *web = (__bridge WKWebView *)view;
    NSView *parent = web.superview;
    if (!parent) return NULL;
    for (NSView *child in parent.subviews) {
        if ([child isKindOfClass:MPicPhotoView.class]) return (__bridge void *)child.layer;
    }
    MPicPhotoView *photo = [[MPicPhotoView alloc] initWithFrame:web.frame];
    photo.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    photo.wantsLayer = YES;
    [parent addSubview:photo positioned:NSWindowBelow relativeTo:web];
    CAMetalLayer *layer = (CAMetalLayer *)photo.layer;
    if (![layer isKindOfClass:CAMetalLayer.class]) return NULL;
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    layer.colorspace = space;
    if (space) CGColorSpaceRelease(space);
    return (__bridge void *)layer;
}
