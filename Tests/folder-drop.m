#import <AppKit/AppKit.h>

@interface MPicFolderDrop : NSObject
@property(nonatomic, strong) NSPasteboard *draggingPasteboard;
@end

@implementation MPicFolderDrop
- (NSPoint)draggingLocation { return NSMakePoint(300, 200); }
@end

void mpic_test_folder_drop(void *view) {
    NSString *library = NSProcessInfo.processInfo.environment[@"MPIC_TEST_DIRECTORY"];
    NSString *folder = [library.stringByDeletingLastPathComponent stringByAppendingPathComponent:@"media"];
    MPicFolderDrop *drop = [MPicFolderDrop new];
    drop.draggingPasteboard = [NSPasteboard pasteboardWithUniqueName];
    [drop.draggingPasteboard writeObjects:@[[NSURL fileURLWithPath:folder isDirectory:YES]]];
    NSView *target = (__bridge NSView *)view;
    [target draggingEntered:(id<NSDraggingInfo>)drop];
    [target performDragOperation:(id<NSDraggingInfo>)drop];
    [drop.draggingPasteboard releaseGlobally];
}

#import <WebKit/WebKit.h>

void mpic_test_snapshot(void *view, const char *name) {
    NSString *output = NSProcessInfo.processInfo.environment[@"MPIC_TEST_SCREENSHOTS"];
    if (!output.length) return;
    NSString *path = [output stringByAppendingPathComponent:[NSString stringWithUTF8String:name]];
    WKWebView *web = (__bridge WKWebView *)view;
    [web takeSnapshotWithConfiguration:nil completionHandler:^(NSImage *image, NSError *error) {
        if (!image || error) return;
        NSBitmapImageRep *rep = [NSBitmapImageRep imageRepWithData:image.TIFFRepresentation];
        [[rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:path atomically:YES];
    }];
}
