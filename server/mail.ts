import nodemailer from 'nodemailer';

export type SendMail = (to: string, subject: string, text: string) => Promise<void>;

/** Sends through SMTP_URL. Without it, mail is printed to the server log, which is enough to try the app. */
export function createMailer(smtpUrl: string | undefined, from: string): SendMail {
  if (!smtpUrl) {
    console.warn('SMTP_URL is not set: sign-in emails are printed here instead of being sent.');
    return async (to, subject, text) => console.log(`\n--- mail to ${to}: ${subject}\n${text}\n---\n`);
  }
  const transport = nodemailer.createTransport(smtpUrl);
  return async (to, subject, text) => { await transport.sendMail({ from, to, subject, text }); };
}
