/**
 * Alacrán is dark only (2026-12-11, on the owner's word: Light and System were removed with the Appearance
 * setting). The tokens are app/globals.css's single :root. THEME_INIT_SCRIPT runs before first paint and only tells
 * the Mac shell to draw its glass dark, which would otherwise follow macOS. ES5: it runs before anything else.
 */
export const THEME_INIT_SCRIPT = `(function(){try{if(window.alacran&&window.alacran.appearance)window.alacran.appearance.set("dark")}catch(e){}})();`
