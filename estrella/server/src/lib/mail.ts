import nodemailer from 'nodemailer';
import { config } from '../config.ts';

let transport: nodemailer.Transporter | null = null;

export const mailEnabled = () => !!(config.resendKey || config.brevoKey || config.smtpUrl);

/** «Nombre <correo>» o «correo» → { name, email } */
function parseFrom(from: string) {
  const m = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  return m ? { name: m[1].replace(/^"|"$/g, '') || undefined, email: m[2] } : { email: from.trim() };
}

/** Envía un correo con Resend (RESEND_API_KEY), Brevo (BREVO_API_KEY) o SMTP (SMTP_URL). Devuelve false si no hay servicio de correo o falla. */
export async function sendMail(to: string, subject: string, text: string, html?: string): Promise<boolean> {
  try {
    if (config.resendKey) {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.resendKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from: config.mailFrom, to: [to], subject, text, ...(html ? { html } : {}), ...(config.replyTo ? { reply_to: config.replyTo } : {}) }),
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) throw new Error(`Resend ${r.status}: ${(await r.text()).slice(0, 300)}`);
      return true;
    }
    if (config.brevoKey) {
      const r = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': config.brevoKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ sender: parseFrom(config.mailFrom), to: [{ email: to }], subject, textContent: text, ...(html ? { htmlContent: html } : {}) }),
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) throw new Error(`Brevo ${r.status}: ${(await r.text()).slice(0, 300)}`);
      return true;
    }
    if (!config.smtpUrl) return false;
    transport ??= nodemailer.createTransport(config.smtpUrl);
    await transport.sendMail({ from: config.mailFrom, to, subject, text, ...(html ? { html } : {}) });
    return true;
  } catch (e) {
    console.error('[correo] no se pudo enviar:', (e as Error).message);
    return false;
  }
}
