import { once } from "node:events";
import { createServer, type AddressInfo, type Server } from "node:net";

import { createTransport } from "nodemailer";
import { afterEach, describe, expect, test, vi } from "vitest";

import { sendEmail, smtpOptions } from "../src/email-transport.js";
import type { EmailSettings } from "../src/runtime-config.js";

vi.mock("nodemailer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("nodemailer")>();
  return { ...actual, createTransport: vi.fn(actual.createTransport) };
});

const settings: EmailSettings = {
  from: "sender@example.com",
  to: ["first@example.com", "second@example.com"],
  smtp: {
    host: "smtp.example.com",
    port: 465,
    username: "synthetic-user",
    password: "synthetic-app-password"
  }
};
const email = { subject: "BOOKED: Début — Synthetic", text: "9:30–10:20 AM\n" };

const servers: Server[] = [];
afterEach(() => {
  vi.mocked(createTransport).mockClear();
  for (const server of servers.splice(0)) server.close();
});

/** Replaces the network with a transport that returns the built message. */
function captureMessages(rejected: readonly string[] = []) {
  const messages: string[] = [];
  const envelopes: unknown[] = [];
  vi.mocked(createTransport).mockImplementationOnce((() => ({
    close: () => undefined,
    sendMail: async (message: object) => {
      const { createTransport: create } =
        await vi.importActual<typeof import("nodemailer")>("nodemailer");
      const info = await create({
        streamTransport: true,
        buffer: true
      }).sendMail(message);
      messages.push(String(info.message));
      envelopes.push(info.envelope);
      return { rejected };
    }
  })) as unknown as typeof createTransport);
  return { messages, envelopes };
}

/** Listens on loopback and records everything the client sends. */
async function localServer(
  respond: (line: string) => string | undefined,
  greeting?: string
) {
  const received: string[] = [];
  let closed: Promise<unknown> | undefined;
  const server = createServer((socket) => {
    closed = once(socket, "close");
    socket.on("error", () => undefined);
    if (greeting !== undefined) socket.write(greeting);
    socket.on("data", (chunk) => {
      received.push(chunk.toString("utf8"));
      const reply = respond(chunk.toString("utf8"));
      if (reply !== undefined) socket.write(reply);
    });
  });
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    received,
    connectionClosed: () => closed,
    settings: {
      ...settings,
      smtp: {
        ...settings.smtp,
        host: "127.0.0.1",
        port: (server.address() as AddressInfo).port
      }
    }
  };
}

describe("smtpOptions", () => {
  test("uses immediate TLS on port 465", () => {
    expect(smtpOptions(settings)).toMatchObject({
      host: "smtp.example.com",
      port: 465,
      secure: true,
      auth: { user: "synthetic-user", pass: "synthetic-app-password" }
    });
  });

  test("requires a TLS upgrade on every other port", () => {
    expect(
      smtpOptions({ ...settings, smtp: { ...settings.smtp, port: 587 } })
    ).toMatchObject({ port: 587, secure: false, requireTLS: true });
  });

  test("checks certificates and logs nothing", () => {
    expect(smtpOptions(settings)).toMatchObject({
      tls: { rejectUnauthorized: true },
      logger: false,
      debug: false
    });
  });
});

describe("sendEmail", () => {
  test("sends one plain-text message to every recipient", async () => {
    const { messages, envelopes } = captureMessages();
    await sendEmail(settings, email);
    expect(createTransport).toHaveBeenCalledOnce();
    expect(createTransport).toHaveBeenCalledWith(smtpOptions(settings));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatch(/^From: sender@example\.com\r?$/mu);
    expect(messages[0]).toMatch(/^Content-Type: text\/plain; charset=utf-8/mu);
    expect(messages[0]).not.toContain("multipart");
    expect(envelopes[0]).toEqual({
      from: "sender@example.com",
      to: ["first@example.com", "second@example.com"]
    });
  });

  test("shows the sender's display name", async () => {
    const { messages } = captureMessages();
    await sendEmail(
      {
        ...settings,
        from: { name: "Pilates Booker", address: "sender@example.com" }
      },
      email
    );
    expect(messages[0]).toMatch(
      /^From: "?Pilates Booker"? <sender@example\.com>\r?$/mu
    );
  });

  test("adds no address for punctuation in the display name", async () => {
    const { envelopes } = captureMessages();
    await sendEmail(
      {
        ...settings,
        from: {
          name: 'Booker, "Pilates" <other@example.com>, x@example.com',
          address: "sender@example.com"
        }
      },
      email
    );
    expect(envelopes[0]).toEqual({
      from: "sender@example.com",
      to: ["first@example.com", "second@example.com"]
    });
  });

  test("fails when the server refuses any recipient", async () => {
    captureMessages(["second@example.com"]);
    await expect(sendEmail(settings, email)).rejects.toThrow();
  });

  test("sends nothing private to a server without TLS", async () => {
    const server = await localServer(
      (line) =>
        line.startsWith("EHLO")
          ? "250-synthetic\r\n250 AUTH PLAIN LOGIN\r\n"
          : "502 not supported\r\n",
      "220 synthetic\r\n"
    );
    await expect(sendEmail(server.settings, email)).rejects.toThrow();
    const received = server.received.join("");
    expect(received).toContain("EHLO");
    expect(received).not.toMatch(/AUTH|MAIL FROM|DATA|example\.com/u);
    expect(received).not.toContain(
      Buffer.from("synthetic-app-password").toString("base64")
    );
  });

  test.each([
    ["never greets the client", undefined],
    ["stops responding after its greeting", "220 synthetic\r\n"]
  ])("gives up on a server that %s", async (_name, greeting) => {
    const server = await localServer(() => undefined, greeting);
    const started = Date.now();
    await expect(sendEmail(server.settings, email, 250)).rejects.toThrow();
    await server.connectionClosed();
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});
