// What the strict page policy of nginx asks from the libraries (SDD 6.1.4 A05, docker/web/nginx.conf). Imported
// first by main.tsx: zod reads its setting when a schema is made.
import { config } from 'zod';

// Zod would otherwise try to make faster checks with eval, which the policy refuses and reports.
config({ jitless: true });

// An open dialog adds one <style> that stops the page behind it from scrolling (react-remove-scroll, which
// reads the nonce from this name). Without the nonce of this answer the browser refuses it.
const nonce = document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')?.nonce;
if (nonce) Object.assign(window, { __webpack_nonce__: nonce });
