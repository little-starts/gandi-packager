#import <UIKit/UIKit.h>

int player_control(void *ptr, const char *raw) {
    UIViewController *controller = (__bridge UIViewController *)ptr;
    UIApplication *app = UIApplication.sharedApplication;
    NSString *action = [NSString stringWithUTF8String:raw];
    if ([action isEqualToString:@"state"]) return app.statusBarHidden;
    if ([action isEqualToString:@"canOrient"]) {
        if (@available(iOS 16.0, *)) return 1;
        return 0;
    }
    if ([action isEqualToString:@"enter"] || [action isEqualToString:@"leave"]) {
        [app setStatusBarHidden:[action isEqualToString:@"enter"] withAnimation:UIStatusBarAnimationFade];
        return 1;
    }
    if (@available(iOS 16.0, *)) {
        UIWindowScene *scene = controller.view.window.windowScene;
        if (!scene) return -1;
        UIInterfaceOrientationMask mask;
        if ([action isEqualToString:@"auto"]) mask = UIInterfaceOrientationMaskAllButUpsideDown;
        else if ([action isEqualToString:@"landscape"]) mask = UIInterfaceOrientationMaskLandscape;
        else if ([action isEqualToString:@"portrait"]) mask = UIInterfaceOrientationMaskPortrait;
        else return -1;
        if (!(mask & [app supportedInterfaceOrientationsForWindow:controller.view.window])) return -1;
        [controller setNeedsUpdateOfSupportedInterfaceOrientations];
        [scene requestGeometryUpdateWithPreferences:[[UIWindowSceneGeometryPreferencesIOS alloc] initWithInterfaceOrientations:mask] errorHandler:nil];
        return 1;
    }
    return -1;
}
