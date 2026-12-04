#import <Foundation/Foundation.h>

// The sink is injectable; transition tests never touch a notification center.
@interface MoomuxWaitingNotices : NSObject
- (instancetype)initWithPost:(void (^)(NSString *, NSDictionary *))post
                      remove:(void (^)(NSString *))remove;
- (void)apply:(NSDictionary *)state appActive:(BOOL)active;
- (BOOL)accepts:(NSString *)identifier;
- (NSDictionary *)targetForKey:(NSString *)identifier;
- (void)routeResponse:(NSString *)identifier action:(NSString *)action prefix:(NSString *)prefix
               select:(void (^)(NSDictionary *))select;
@end
