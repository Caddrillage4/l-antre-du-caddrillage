#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <sys/socket.h>
#import <netinet/in.h>
#import <arpa/inet.h>
#import <unistd.h>
#import <signal.h>

static NSString *mimeTypeForExtension(NSString *ext) {
    NSString *e = ext.lowercaseString;
    if ([e isEqualToString:@"html"] || [e isEqualToString:@"htm"]) return @"text/html; charset=utf-8";
    if ([e isEqualToString:@"js"] || [e isEqualToString:@"mjs"]) return @"application/javascript; charset=utf-8";
    if ([e isEqualToString:@"css"]) return @"text/css; charset=utf-8";
    if ([e isEqualToString:@"json"]) return @"application/json; charset=utf-8";
    if ([e isEqualToString:@"pdf"]) return @"application/pdf";
    if ([e isEqualToString:@"odt"]) return @"application/vnd.oasis.opendocument.text";
    if ([e isEqualToString:@"zip"]) return @"application/zip";
    if ([e isEqualToString:@"svg"]) return @"image/svg+xml";
    if ([e isEqualToString:@"png"]) return @"image/png";
    if ([e isEqualToString:@"jpg"] || [e isEqualToString:@"jpeg"]) return @"image/jpeg";
    if ([e isEqualToString:@"gif"]) return @"image/gif";
    if ([e isEqualToString:@"webp"]) return @"image/webp";
    if ([e isEqualToString:@"ico"]) return @"image/x-icon";
    if ([e isEqualToString:@"woff2"]) return @"font/woff2";
    if ([e isEqualToString:@"woff"]) return @"font/woff";
    if ([e isEqualToString:@"ttf"]) return @"font/ttf";
    if ([e isEqualToString:@"otf"]) return @"font/otf";
    if ([e isEqualToString:@"mp3"]) return @"audio/mpeg";
    if ([e isEqualToString:@"ogg"]) return @"audio/ogg";
    if ([e isEqualToString:@"wav"]) return @"audio/wav";
    if ([e isEqualToString:@"mp4"]) return @"video/mp4";
    if ([e isEqualToString:@"txt"] || [e isEqualToString:@"twee"]) return @"text/plain; charset=utf-8";
    return @"application/octet-stream";
}

static void writeAllBytes(int fd, const uint8_t *bytes, size_t len) {
    size_t sent = 0;
    while (sent < len) {
        ssize_t n = write(fd, bytes + sent, len - sent);
        if (n <= 0) break;
        sent += (size_t)n;
    }
}

@interface AppDelegate : NSObject <NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, NSWindowDelegate>
@property (strong, nonatomic) NSWindow *window;
@property (strong, nonatomic) WKWebView *webView;
@property (assign, nonatomic) int serverFd;
@property (assign, nonatomic) uint16_t serverPort;
@property (copy, nonatomic) NSString *rootDir;
@end

@implementation AppDelegate

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    signal(SIGPIPE, SIG_IGN);
    self.serverFd = -1;
    self.serverPort = 0;

    // 1. Configuration de WKWebView
    WKWebViewConfiguration *config = [[WKWebViewConfiguration alloc] init];
    WKPreferences *preferences = config.preferences;
    [preferences setValue:@YES forKey:@"allowFileAccessFromFileURLs"];
    @try {
        [config setValue:@YES forKey:@"allowUniversalAccessFromFileURLs"];
    } @catch (NSException *e) {}
    [preferences setValue:@YES forKey:@"developerExtrasEnabled"];

    // 2. Fenêtre Principale macOS Native
    NSRect screenRect = [[NSScreen mainScreen] visibleFrame];
    CGFloat winWidth = MIN(1280.0, screenRect.size.width * 0.90);
    CGFloat winHeight = MIN(880.0, screenRect.size.height * 0.90);
    NSRect windowRect = NSMakeRect((screenRect.size.width - winWidth) / 2.0,
                                   (screenRect.size.height - winHeight) / 2.0,
                                   winWidth, winHeight);

    NSWindowStyleMask styleMask = NSWindowStyleMaskTitled |
                                  NSWindowStyleMaskClosable |
                                  NSWindowStyleMaskMiniaturizable |
                                  NSWindowStyleMaskResizable |
                                  NSWindowStyleMaskFullSizeContentView;

    self.window = [[NSWindow alloc] initWithContentRect:windowRect
                                              styleMask:styleMask
                                                backing:NSBackingStoreBuffered
                                                  defer:NO];

    self.window.title = @"L'antre du caddrillage";
    self.window.titleVisibility = NSWindowTitleHidden;
    self.window.titlebarAppearsTransparent = YES;
    self.window.minSize = NSMakeSize(780, 520);
    self.window.backgroundColor = [NSColor colorWithCalibratedRed:0.06 green:0.06 blue:0.08 alpha:1.0];
    self.window.delegate = self;

    // 3. Initialisation de la WebKit View
    self.webView = [[WKWebView alloc] initWithFrame:self.window.contentView.bounds configuration:config];
    self.webView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    self.webView.navigationDelegate = self;
    self.webView.UIDelegate = self;
    [self.webView setValue:@NO forKey:@"drawsBackground"];

    [self.window.contentView addSubview:self.webView];

    // 4. Menus macOS Natifs
    [self setupMainMenu];

    // 5. Démarrage du mini-serveur HTTP local (127.0.0.1) & chargement de l'app
    [self loadAppContent];

    [self.window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
}

- (void)applicationWillTerminate:(NSNotification *)notification {
    if (self.serverFd >= 0) {
        close(self.serverFd);
        self.serverFd = -1;
    }
}

- (BOOL)startLocalLoopbackServerForDir:(NSString *)dirPath {
    self.rootDir = [dirPath stringByStandardizingPath];
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) return NO;

    int yes = 1;
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, sizeof(yes));

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);

    // Port fixe 47350 pour conserver le même origin (IndexedDB / localStorage persistants entre lancements)
    addr.sin_port = htons(47350);
    if (bind(fd, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        // Fallback port libre si 47350 est déjà pris
        addr.sin_port = htons(0);
        if (bind(fd, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
            close(fd);
            return NO;
        }
    }

    if (listen(fd, 32) < 0) {
        close(fd);
        return NO;
    }

    struct sockaddr_in boundAddr;
    socklen_t len = sizeof(boundAddr);
    if (getsockname(fd, (struct sockaddr *)&boundAddr, &len) == 0) {
        self.serverPort = ntohs(boundAddr.sin_port);
    }
    self.serverFd = fd;

    NSString *baseDir = self.rootDir;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        while (self.serverFd >= 0) {
            struct sockaddr_in clientAddr;
            socklen_t clientLen = sizeof(clientAddr);
            int clientFd = accept(fd, (struct sockaddr *)&clientAddr, &clientLen);
            if (clientFd < 0) break;

            dispatch_async(dispatch_get_global_queue(QOS_CLASS_DEFAULT, 0), ^{
                @autoreleasepool {
                    char reqBuf[8192];
                    ssize_t r = read(clientFd, reqBuf, sizeof(reqBuf) - 1);
                    if (r <= 0) {
                        close(clientFd);
                        return;
                    }
                    reqBuf[r] = '\0';

                    NSString *reqStr = [NSString stringWithUTF8String:reqBuf];
                    NSString *firstLine = [[reqStr componentsSeparatedByString:@"\r\n"] firstObject];
                    NSArray<NSString *> *parts = [firstLine componentsSeparatedByString:@" "];
                    if (parts.count < 2) {
                        close(clientFd);
                        return;
                    }

                    NSString *method = parts[0];
                    BOOL isHead = [method isEqualToString:@"HEAD"];
                    NSString *rawTarget = parts[1];
                    NSRange qRange = [rawTarget rangeOfString:@"?"];
                    NSString *pathPart = (qRange.location != NSNotFound) ? [rawTarget substringToIndex:qRange.location] : rawTarget;
                    NSString *decodedPath = [pathPart stringByRemovingPercentEncoding] ?: pathPart;
                    if ([decodedPath isEqualToString:@"/"] || decodedPath.length == 0) {
                        decodedPath = @"/index.html";
                    }

                    // Empêcher toute sortie hors du dossier Resources
                    NSString *relPath = [decodedPath hasPrefix:@"/"] ? [decodedPath substringFromIndex:1] : decodedPath;
                    NSString *fullPath = [[baseDir stringByAppendingPathComponent:relPath] stringByStandardizingPath];
                    NSFileManager *fm = [NSFileManager defaultManager];
                    BOOL isDir = NO;
                    BOOL allowed = [fullPath hasPrefix:baseDir] && [fm fileExistsAtPath:fullPath isDirectory:&isDir] && !isDir;

                    if (!allowed) {
                        const char *notFound = "HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\nConnection: close\r\n\r\nNot Found";
                        writeAllBytes(clientFd, (const uint8_t *)notFound, strlen(notFound));
                        close(clientFd);
                        return;
                    }

                    NSData *fileData = [NSData dataWithContentsOfFile:fullPath];
                    if (!fileData) {
                        const char *errResp = "HTTP/1.1 500 Internal Server Error\r\nContent-Length: 5\r\nConnection: close\r\n\r\nError";
                        writeAllBytes(clientFd, (const uint8_t *)errResp, strlen(errResp));
                        close(clientFd);
                        return;
                    }

                    NSString *mime = mimeTypeForExtension(fullPath.pathExtension);
                    NSString *headers = [NSString stringWithFormat:
                        @"HTTP/1.1 200 OK\r\n"
                         "Content-Type: %@\r\n"
                         "Content-Length: %lu\r\n"
                         "Cache-Control: no-cache\r\n"
                         "Access-Control-Allow-Origin: *\r\n"
                         "Connection: close\r\n\r\n",
                        mime, (unsigned long)fileData.length];
                    NSData *headerData = [headers dataUsingEncoding:NSUTF8StringEncoding];
                    writeAllBytes(clientFd, (const uint8_t *)headerData.bytes, headerData.length);
                    if (!isHead && fileData.length > 0) {
                        writeAllBytes(clientFd, (const uint8_t *)fileData.bytes, fileData.length);
                    }
                    close(clientFd);
                }
            });
        }
    });

    return YES;
}

- (void)setupMainMenu {
    NSMenu *menubar = [[NSMenu alloc] init];

    // Menu App
    NSMenuItem *appMenuItem = [[NSMenuItem alloc] init];
    [menubar addItem:appMenuItem];
    NSMenu *appMenu = [[NSMenu alloc] init];
    [appMenu addItemWithTitle:@"À propos de L'antre du caddrillage" action:@selector(orderFrontStandardAboutPanel:) keyEquivalent:@""];
    [appMenu addItem:[NSMenuItem separatorItem]];
    [appMenu addItemWithTitle:@"Masquer l'application" action:@selector(hide:) keyEquivalent:@"h"];
    NSMenuItem *hideOthers = [appMenu addItemWithTitle:@"Masquer les autres" action:@selector(hideOtherApplications:) keyEquivalent:@"h"];
    [hideOthers setKeyEquivalentModifierMask:(NSEventModifierFlagOption | NSEventModifierFlagCommand)];
    [appMenu addItemWithTitle:@"Tout afficher" action:@selector(unhideAllApplications:) keyEquivalent:@""];
    [appMenu addItem:[NSMenuItem separatorItem]];
    [appMenu addItemWithTitle:@"Quitter L'antre du caddrillage" action:@selector(terminate:) keyEquivalent:@"q"];
    [appMenuItem setSubmenu:appMenu];

    // Menu Édition
    NSMenuItem *editMenuItem = [[NSMenuItem alloc] init];
    [menubar addItem:editMenuItem];
    NSMenu *editMenu = [[NSMenu alloc] initWithTitle:@"Édition"];
    [editMenu addItemWithTitle:@"Annuler" action:@selector(undo:) keyEquivalent:@"z"];
    [editMenu addItemWithTitle:@"Rétablir" action:@selector(redo:) keyEquivalent:@"Z"];
    [editMenu addItem:[NSMenuItem separatorItem]];
    [editMenu addItemWithTitle:@"Couper" action:@selector(cut:) keyEquivalent:@"x"];
    [editMenu addItemWithTitle:@"Copier" action:@selector(copy:) keyEquivalent:@"c"];
    [editMenu addItemWithTitle:@"Coller" action:@selector(paste:) keyEquivalent:@"v"];
    [editMenu addItemWithTitle:@"Tout sélectionner" action:@selector(selectAll:) keyEquivalent:@"a"];
    [editMenuItem setSubmenu:editMenu];

    // Menu Présentation
    NSMenuItem *viewMenuItem = [[NSMenuItem alloc] init];
    [menubar addItem:viewMenuItem];
    NSMenu *viewMenu = [[NSMenu alloc] initWithTitle:@"Présentation"];
    [viewMenu addItemWithTitle:@"Recharger la page" action:@selector(reloadPage:) keyEquivalent:@"r"];
    [viewMenu addItemWithTitle:@"Zoom avant" action:@selector(zoomIn:) keyEquivalent:@"+"];
    [viewMenu addItemWithTitle:@"Zoom arrière" action:@selector(zoomOut:) keyEquivalent:@"-"];
    [viewMenu addItemWithTitle:@"Taille réelle" action:@selector(resetZoom:) keyEquivalent:@"0"];
    [viewMenu addItem:[NSMenuItem separatorItem]];
    [viewMenu addItemWithTitle:@"Activer/Désactiver le plein écran" action:@selector(toggleFullScreen:) keyEquivalent:@"f"];
    [viewMenuItem setSubmenu:viewMenu];

    // Menu Fenêtre
    NSMenuItem *windowMenuItem = [[NSMenuItem alloc] init];
    [menubar addItem:windowMenuItem];
    NSMenu *windowMenu = [[NSMenu alloc] initWithTitle:@"Fenêtre"];
    [windowMenu addItemWithTitle:@"Réduire" action:@selector(miniaturize:) keyEquivalent:@"m"];
    [windowMenu addItemWithTitle:@"Zoomer" action:@selector(zoom:) keyEquivalent:@""];
    [windowMenuItem setSubmenu:windowMenu];

    [NSApp setMainMenu:menubar];
}

- (void)reloadPage:(id)sender {
    [self.webView reload];
}

- (void)zoomIn:(id)sender {
    self.webView.pageZoom += 0.1;
}

- (void)zoomOut:(id)sender {
    if (self.webView.pageZoom > 0.4) {
        self.webView.pageZoom -= 0.1;
    }
}

- (void)resetZoom:(id)sender {
    self.webView.pageZoom = 1.0;
}

- (void)loadAppContent {
    NSURL *resourceURL = [[NSBundle mainBundle] resourceURL];
    NSURL *indexURL = [resourceURL URLByAppendingPathComponent:@"index.html"];

    if (![[NSFileManager defaultManager] fileExistsAtPath:indexURL.path]) {
        NSString *currentPath = [[NSFileManager defaultManager] currentDirectoryPath];
        indexURL = [NSURL fileURLWithPath:[currentPath stringByAppendingPathComponent:@"index.html"]];
        resourceURL = [NSURL fileURLWithPath:currentPath];
    }

    if ([[NSFileManager defaultManager] fileExistsAtPath:indexURL.path]) {
        // Lancer le mini-serveur local HTTP (127.0.0.1) pour un support parfait de PDF.js, Workers, fetch() & IndexedDB hors-ligne
        if ([self startLocalLoopbackServerForDir:resourceURL.path] && self.serverPort > 0) {
            NSString *urlStr = [NSString stringWithFormat:@"http://127.0.0.1:%u/index.html", self.serverPort];
            NSURLRequest *req = [NSURLRequest requestWithURL:[NSURL URLWithString:urlStr]];
            [self.webView loadRequest:req];
        } else {
            [self.webView loadFileURL:indexURL allowingReadAccessToURL:resourceURL];
        }
    } else {
        NSString *htmlError = @"<html><body style='background:#111;color:#eee;font-family:sans-serif;padding:40px;'>"
                               "<h2>Fichier index.html introuvable</h2>"
                               "<p>Vérifiez que le contenu de l'application est bien placé dans le dossier Resources.</p>"
                               "</body></html>";
        [self.webView loadHTMLString:htmlError baseURL:nil];
    }
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender {
    return YES;
}

#pragma mark - WKNavigationDelegate

- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)navigationAction decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
    if (@available(macOS 11.3, *)) {
        if (navigationAction.shouldPerformDownload) {
            decisionHandler(WKNavigationActionPolicyDownload);
            return;
        }
    }

    NSURL *targetURL = navigationAction.request.URL;

    if (navigationAction.navigationType == WKNavigationTypeLinkActivated) {
        NSString *host = targetURL.host.lowercaseString ?: @"";
        BOOL isLocal = [host isEqualToString:@"127.0.0.1"] || [host isEqualToString:@"localhost"];
        if (!isLocal && ([targetURL.scheme isEqualToString:@"http"] || [targetURL.scheme isEqualToString:@"https"])) {
            [[NSWorkspace sharedWorkspace] openURL:targetURL];
            decisionHandler(WKNavigationActionPolicyCancel);
            return;
        }
    }
    decisionHandler(WKNavigationActionPolicyAllow);
}

- (void)webView:(WKWebView *)webView navigationAction:(WKNavigationAction *)navigationAction didBecomeDownload:(WKDownload *)download API_AVAILABLE(macos(11.3)) {
    download.delegate = self;
}

- (void)webView:(WKWebView *)webView navigationResponse:(WKNavigationResponse *)navigationResponse didBecomeDownload:(WKDownload *)download API_AVAILABLE(macos(11.3)) {
    download.delegate = self;
}

#pragma mark - WKDownloadDelegate

- (void)download:(WKDownload *)download decideDestinationUsingResponse:(NSURLResponse *)response suggestedFilename:(NSString *)suggestedFilename completionHandler:(void (^)(NSURL * _Nullable destination))completionHandler API_AVAILABLE(macos(11.3)) {
    dispatch_async(dispatch_get_main_queue(), ^{
        NSSavePanel *panel = [NSSavePanel savePanel];
        panel.canCreateDirectories = YES;
        panel.nameFieldStringValue = (suggestedFilename && suggestedFilename.length > 0) ? suggestedFilename : @"document.pdf";
        NSArray *dlDirs = NSSearchPathForDirectoriesInDomains(NSDownloadsDirectory, NSUserDomainMask, YES);
        if (dlDirs.count > 0) {
            panel.directoryURL = [NSURL fileURLWithPath:dlDirs[0]];
        }
        [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result) {
            if (result == NSModalResponseOK && panel.URL) {
                if ([[NSFileManager defaultManager] fileExistsAtPath:panel.URL.path]) {
                    [[NSFileManager defaultManager] removeItemAtURL:panel.URL error:nil];
                }
                completionHandler(panel.URL);
            } else {
                completionHandler(nil);
            }
        }];
    });
}

- (void)downloadDidFinish:(WKDownload *)download API_AVAILABLE(macos(11.3)) {
    // Téléchargement terminé proprement
}

- (void)download:(WKDownload *)download didFailWithError:(NSError *)error resumeData:(NSData *)resumeData API_AVAILABLE(macos(11.3)) {
    NSLog(@"WKDownload error: %@", error);
}

// Support des liens avec target="_blank"
- (WKWebView *)webView:(WKWebView *)webView createWebViewWithConfiguration:(WKWebViewConfiguration *)configuration forNavigationAction:(WKNavigationAction *)navigationAction windowFeatures:(WKWindowFeatures *)windowFeatures {
    if (navigationAction.targetFrame == nil) {
        NSURL *url = navigationAction.request.URL;
        if (url && ([url.scheme isEqualToString:@"http"] || [url.scheme isEqualToString:@"https"])) {
            [[NSWorkspace sharedWorkspace] openURL:url];
        }
    }
    return nil;
}

#pragma mark - WKUIDelegate

- (void)webView:(WKWebView *)webView runJavaScriptAlertPanelWithMessage:(NSString *)message initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(void))completionHandler {
    NSAlert *alert = [[NSAlert alloc] init];
    [alert setMessageText:@"L'antre du caddrillage"];
    [alert setInformativeText:message];
    [alert addButtonWithTitle:@"OK"];
    [alert runModal];
    completionHandler();
}

- (void)webView:(WKWebView *)webView runJavaScriptConfirmPanelWithMessage:(NSString *)message initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(BOOL result))completionHandler {
    NSAlert *alert = [[NSAlert alloc] init];
    [alert setMessageText:@"L'antre du caddrillage"];
    [alert setInformativeText:message];
    [alert addButtonWithTitle:@"Confirmer"];
    [alert addButtonWithTitle:@"Annuler"];
    NSModalResponse response = [alert runModal];
    completionHandler(response == NSAlertFirstButtonReturn);
}

@end

int main(int argc, const char * argv[]) {
    @autoreleasepool {
        NSApplication *app = [NSApplication sharedApplication];
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        AppDelegate *delegate = [[AppDelegate alloc] init];
        [app setDelegate:delegate];
        [app run];
    }
    return 0;
}
