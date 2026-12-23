#import <Foundation/Foundation.h>

void noto_disable_macos_autocorrect(void) {
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    // Disable macOS WKWebView inline autocorrect bubbles and smart substitutions
    // app-wide (matching native Mac note/code editors). Red-underline spellcheck
    // remains controlled by the in-app "Spell checking" setting.
    [defaults setBool:NO forKey:@"WebAutomaticSpellingCorrectionEnabled"];
    [defaults setBool:NO forKey:@"WebAutomaticTextReplacementEnabled"];
    [defaults setBool:NO forKey:@"WebAutomaticDashSubstitutionEnabled"];
    [defaults setBool:NO forKey:@"WebAutomaticQuoteSubstitutionEnabled"];
    [defaults setBool:NO forKey:@"WebGrammarCheckingEnabled"];
}
