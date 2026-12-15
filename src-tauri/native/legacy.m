#import <Foundation/Foundation.h>

int mpic_legacy_identity(const char *path, uint8_t *volume, uint64_t *number, double *created) {
    @autoreleasepool {
        NSString *name = [NSString stringWithUTF8String:path];
        if (!name.isAbsolutePath) return 0;
        NSURL *url = [NSURL fileURLWithPath:name isDirectory:NO];
        NSDictionary *values = [url resourceValuesForKeys:@[
            NSURLIsRegularFileKey, NSURLVolumeUUIDStringKey, NSURLFileIdentifierKey, NSURLCreationDateKey
        ] error:nil];
        NSString *identifier = values[NSURLVolumeUUIDStringKey];
        NSNumber *inode = values[NSURLFileIdentifierKey];
        NSDate *date = values[NSURLCreationDateKey];
        if (![values[NSURLIsRegularFileKey] isEqual:@YES] ||
            ![identifier isKindOfClass:NSString.class] || ![inode isKindOfClass:NSNumber.class] ||
            ![date isKindOfClass:NSDate.class]) return 0;
        NSUUID *uuid = [[NSUUID alloc] initWithUUIDString:identifier];
        if (!uuid) return 0;
        [uuid getUUIDBytes:volume];
        *number = inode.unsignedLongLongValue;
        *created = date.timeIntervalSinceReferenceDate;
        return 1;
    }
}
