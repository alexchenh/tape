import type { Env } from './platform.ts';

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Where the app is served, for links and the logo in an email. Local dev has no public hostname. */
export function publicOrigin(env: Pick<Env, 'PUBLIC_HOSTNAME'>): string {
  return env.PUBLIC_HOSTNAME && !env.PUBLIC_HOSTNAME.startsWith('REPLACE_') ? 'https://' + env.PUBLIC_HOSTNAME : 'http://localhost:8787';
}

export type EmailContent = {
  /** The app's origin, for the logo. */
  origin: string;
  /** The line mail clients show next to the subject. */
  preheader: string;
  title: string;
  /** One line under the title, such as the event or the person. */
  lead?: string;
  /** Label and value rows in a small panel. */
  details?: Array<[label: string, value: string]>;
  /** Something a person wrote, shown as written (line breaks kept). */
  quote?: string;
  button?: { label: string; url: string };
  /** Show the button's link as text too, for clients that block buttons. */
  showLink?: boolean;
  footer: string;
};

const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

/**
 * Every email Tape sends: logo, one neutral card, at most one dark button, a footer line. Tables with bgcolor attributes and no
 * block-level children keep the layout intact when the client blocks images or strips styles, and the logo is a PNG because mail clients block inline SVG.
 */
export function renderEmail(content: EmailContent): string {
  const logo = escapeHtml(new URL('/tape-logo.png', content.origin).href);
  const href = content.button ? escapeHtml(content.button.url) : '';
  const rows = (content.details ?? []).map(([label, value]) => `<tr><td valign="top" style="padding:6px 12px 6px 0;font-family:${font};font-size:13px;line-height:19px;color:#737373;white-space:nowrap">${escapeHtml(label)}</td><td valign="top" style="padding:6px 0;font-family:${font};font-size:13px;line-height:19px;color:#171717">${escapeHtml(value)}</td></tr>`).join('\n');
  const panel = (inner: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#fafafa" style="background:#fafafa;border:1px solid #e5e5e5;border-radius:8px"><tr><td style="padding:8px 14px">${inner}</td></tr></table>`;
  const blocks = [
    content.lead && `<div style="padding-bottom:20px">${escapeHtml(content.lead)}</div>`,
    rows && panel(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">\n${rows}\n</table>`) + '<div style="padding-bottom:20px"></div>',
    content.quote && panel(`<div style="padding:4px 0;font-size:14px;line-height:21px;color:#171717;white-space:pre-wrap;word-break:break-word">${escapeHtml(content.quote)}</div>`) + '<div style="padding-bottom:20px"></div>',
    content.button && `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="#262626" style="background:#262626;border-radius:8px"><a href="${href}" style="display:block;padding:12px 16px;font-family:${font};font-size:14px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none">${escapeHtml(content.button.label)}</a></td></tr></table>`,
    content.button && content.showLink && `<div style="padding-top:24px;font-size:12px;line-height:18px;color:#737373">Button not working? Paste this link into your browser:<br><a href="${href}" style="color:#737373;word-break:break-all">${href}</a></div>`
  ].filter(Boolean).join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;background:#fafafa" bgcolor="#fafafa">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(content.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#fafafa" style="background:#fafafa"><tr><td align="center" style="padding:40px 16px">
<table role="presentation" width="420" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:420px">
<tr><td align="left" style="padding:0 0 20px 0">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="32" height="32" bgcolor="#171717" style="width:32px;height:32px;background:#171717;border-radius:8px;line-height:0;font-size:0"><img src="${logo}" width="32" height="32" alt="" style="display:block;border:0;border-radius:8px"></td>
<td style="padding-left:12px;font-family:${font};font-size:18px;line-height:32px;font-weight:600;color:#171717">Tape</td>
</tr></table>
</td></tr>
<tr><td>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="background:#ffffff;border:1px solid #e5e5e5;border-radius:12px"><tr><td style="padding:28px;font-family:${font};font-size:14px;line-height:21px;color:#525252">
<div style="font-size:20px;line-height:26px;font-weight:600;color:#171717;padding-bottom:8px">${escapeHtml(content.title)}</div>
${blocks}
</td></tr></table>
</td></tr>
<tr><td align="center" style="padding-top:16px;font-family:${font};font-size:12px;line-height:18px;color:#737373">${escapeHtml(content.footer)}</td></tr>
</table></td></tr></table></body></html>`;
}
