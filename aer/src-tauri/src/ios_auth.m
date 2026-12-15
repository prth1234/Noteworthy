#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <AuthenticationServices/AuthenticationServices.h>

typedef void (*NotoOAuthCallback)(void *ctx, const char *callback_url, const char *error_msg);

@interface NotoAuthPresentationContext : NSObject <ASWebAuthenticationPresentationContextProviding>
@end

@implementation NotoAuthPresentationContext
- (ASPresentationAnchor)presentationAnchorForWebAuthenticationSession:(ASWebAuthenticationSession *)session {
    (void)session;
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
        if (scene.activationState == UISceneActivationStateForegroundActive &&
            [scene isKindOfClass:[UIWindowScene class]]) {
            UIWindowScene *windowScene = (UIWindowScene *)scene;
            for (UIWindow *w in windowScene.windows) {
                if (w.isKeyWindow) return w;
            }
            if (windowScene.windows.firstObject) return windowScene.windows.firstObject;
        }
    }
    return [[UIWindow alloc] init];
}
@end

static ASWebAuthenticationSession *s_active_session = nil;
static NotoAuthPresentationContext *s_presentation_ctx = nil;

void noto_ios_oauth_start(
    const char *auth_url_c,
    const char *callback_scheme_c,
    void *ctx,
    NotoOAuthCallback cb
) {
    NSString *urlStr = auth_url_c ? [NSString stringWithUTF8String:auth_url_c] : nil;
    NSString *schemeStr = callback_scheme_c ? [NSString stringWithUTF8String:callback_scheme_c] : nil;
    NSURL *url = urlStr ? [NSURL URLWithString:urlStr] : nil;
    if (!url || !schemeStr.length) {
        cb(ctx, NULL, "Invalid OAuth URL or callback scheme");
        return;
    }

    dispatch_async(dispatch_get_main_queue(), ^{
        s_presentation_ctx = [[NotoAuthPresentationContext alloc] init];
        s_active_session = [[ASWebAuthenticationSession alloc]
            initWithURL:url
            callbackURLScheme:schemeStr
            completionHandler:^(NSURL * _Nullable callbackURL, NSError * _Nullable error) {
                s_active_session = nil;
                s_presentation_ctx = nil;
                if (callbackURL) {
                    cb(ctx, callbackURL.absoluteString.UTF8String, NULL);
                } else {
                    const char *msg = error ? error.localizedDescription.UTF8String : "Sign-in cancelled";
                    cb(ctx, NULL, msg);
                }
            }];
        s_active_session.presentationContextProvider = s_presentation_ctx;
        s_active_session.prefersEphemeralWebBrowserSession = NO;
        if (![s_active_session start]) {
            s_active_session = nil;
            s_presentation_ctx = nil;
            cb(ctx, NULL, "Could not start Google sign-in session");
        }
    });
}
