import { createTransport } from "nodemailer";

import type { ResultEmail } from "./result-email.js";
import type { EmailSettings } from "./runtime-config.js";

export type EmailTransport = (
  settings: EmailSettings,
  email: ResultEmail
) => Promise<void>;

const IMPLICIT_TLS_PORT = 465;
const SEND_LIMIT_MS = 30_000;
const CLOSE_LIMIT_MS = 1_000;

/**
 * Connection options for one send. Every port requires TLS: port 465 from the
 * first byte, any other port through a mandatory upgrade before credentials.
 */
export function smtpOptions({ smtp }: EmailSettings) {
  const implicitTls = smtp.port === IMPLICIT_TLS_PORT;
  return {
    host: smtp.host,
    port: smtp.port,
    secure: implicitTls,
    requireTLS: !implicitTls,
    auth: { user: smtp.username, pass: smtp.password },
    tls: { rejectUnauthorized: true },
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    dnsTimeout: 10_000,
    socketTimeout: 20_000,
    socketCloseTimeout: CLOSE_LIMIT_MS,
    logger: false,
    debug: false
  } as const;
}

/**
 * Makes one attempt to send one message and rejects unless the server accepted
 * it for every recipient. The abort signal bounds the whole attempt and closes
 * its connection, so a stalled server cannot keep the process alive.
 */
export async function sendEmail(
  settings: EmailSettings,
  email: ResultEmail,
  limitMs: number = SEND_LIMIT_MS
): Promise<void> {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), limitMs);
  const transport = createTransport(smtpOptions(settings));
  try {
    const { rejected } = await transport.sendMail({
      from: settings.from,
      to: [...settings.to],
      subject: email.subject,
      text: email.text,
      signal: limit.signal
    });
    if (rejected.length > 0) throw new Error("recipient rejected");
  } finally {
    clearTimeout(timer);
    transport.close();
  }
}
