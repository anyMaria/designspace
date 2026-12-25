/** The one page of the Worker's own: it asks for the code when Claude wants to connect. */

type Step = { step: 'ask'; host: string; wrong?: boolean } | { step: 'bad' };

const T = {
  title: 'Let Claude into Designspace',
  what: 'Claude will see only the notebooks and mood boards that have “Share with Claude” turned on. It can add to them, and it can’t delete anything.',
  how: 'In Designspace, open Settings, then Claude, and press “Connect Claude”. Type the code it shows.',
  code: 'Code',
  connect: 'Connect',
  wrong: 'That code is not right, or it has run out. Make a new one in Designspace.',
  back: (host: string) => `Afterwards you go back to ${host}.`,
  bad: 'This link doesn’t come from Claude, so nothing was connected. Start again from Claude’s settings.',
};

const CSS = `
:root{color-scheme:dark}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#1d1022;color:#f7eefa;font:16px/1.5 system-ui,sans-serif}
main{box-sizing:border-box;width:min(100%,440px);padding:32px 24px}
h1{font-size:26px;line-height:1.2;margin:0 0 16px}
p{margin:0 0 16px;color:#cdbdd3}
label{display:block;margin:24px 0 8px}
input{box-sizing:border-box;width:100%;padding:12px 16px;border:1px solid #57405f;border-radius:12px;background:#2b1931;color:inherit;font:600 24px/1.2 ui-monospace,monospace;letter-spacing:.12em;text-transform:uppercase}
input:focus{outline:2px solid #f0a93f}
button{width:100%;margin:16px 0;padding:14px;border:0;border-radius:999px;background:#f0a93f;color:#1d1022;font:600 16px/1 system-ui,sans-serif;cursor:pointer}
[role=alert]{color:#ffb4a5}
small{color:#a08fa7}`;

const escape = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function page(at: Step, status = 200): Promise<Response> {
  const body =
    at.step === 'bad'
      ? `<p role="alert">${T.bad}</p>`
      : `<p>${T.what}</p><p>${T.how}</p>
<form method="post">
<label for="code">${T.code}</label>
<input id="code" name="code" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="12" required autofocus>
${at.wrong ? `<p role="alert">${T.wrong}</p>` : ''}
<button>${T.connect}</button>
</form>
<small>${escape(T.back(at.host))}</small>`;
  const style = btoa(
    String.fromCharCode(
      ...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(CSS))),
    ),
  );
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${T.title}</title><style>${CSS}</style><main><h1>${T.title}</h1>${body}</main></html>`,
    {
      status,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'same-origin',
        'X-Frame-Options': 'DENY',
        // Browsers check the way back to Claude against `form-action` too.
        'Content-Security-Policy': `default-src 'none'; style-src 'sha256-${style}'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://claude.ai http://localhost:* http://127.0.0.1:*`,
      },
    },
  );
}
