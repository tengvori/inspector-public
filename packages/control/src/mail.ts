// Outbound transactional mail (account confirmation, password reset, invitations). No dependency: a small SMTP
// submission client. TLS is mandatory whenever credentials are sent: smtps:// (implicit TLS, port 465) or smtp://
// with STARTTLS (port 587). Plain smtp:// without STARTTLS is accepted only for a loopback relay without credentials.
// Message bodies are never stored or logged; mail_log keeps the kind, recipient, time and result only.
import { connect as tcp, type Socket } from 'node:net';
import { connect as tlsConnect, type TLSSocket } from 'node:tls';
import { randomBytes } from 'node:crypto';
import type { Db } from './db.js';
import { now } from './db.js';

export interface Mail { to: string; subject: string; text: string; kind: string; /** optional HTML alternative (mailtpl.ts) */ html?: string }
export interface Mailer { from: string; replyTo?: string; send(m: Mail): Promise<void> }

/** Test transport: keeps messages in memory. */
export function memoryMailer(from = 'Tengvori <notifications@example.test>'): Mailer & { sent: Mail[]; fail: boolean } {
  const m = { from, sent: [] as Mail[], fail: false, async send(x: Mail) { if (m.fail) throw new Error('mail transport refused'); m.sent.push(x); } };
  return m;
}

const CRLF = '\r\n';
const clean = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();

/** RFC 5322 message with a UTF-8 subject; lines starting with a dot are escaped for DATA. */
export function compose(from: string, m: Mail, replyTo?: string): string {
  const subject = /^[\x20-\x7e]*$/.test(m.subject) ? clean(m.subject) : `=?UTF-8?B?${Buffer.from(clean(m.subject)).toString('base64')}?=`;
  const domain = from.match(/@([^>\s]+)/)?.[1] ?? 'localhost';
  const head = [
    `From: ${clean(from)}`, `To: ${clean(m.to)}`, ...(replyTo ? [`Reply-To: ${clean(replyTo)}`] : []), `Subject: ${subject}`, `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomBytes(12).toString('hex')}@${domain}>`, 'MIME-Version: 1.0', 'Auto-Submitted: auto-generated',
  ];
  const dots = (t: string) => t.replace(/\r?\n/g, CRLF).split(CRLF).map((l) => (l.startsWith('.') ? '.' + l : l)).join(CRLF);
  if (!m.html) return [...head, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: 8bit'].join(CRLF) + CRLF + CRLF + dots(m.text) + CRLF;
  // multipart/alternative: plain text first, HTML last (clients show the last part they can render)
  const b = 'tv-' + randomBytes(12).toString('hex');
  const html64 = Buffer.from(m.html, 'utf8').toString('base64').replace(/.{1,76}/g, (x) => x + CRLF);
  return [...head, `Content-Type: multipart/alternative; boundary="${b}"`].join(CRLF) + CRLF + CRLF +
    `--${b}${CRLF}Content-Type: text/plain; charset=utf-8${CRLF}Content-Transfer-Encoding: 8bit${CRLF}${CRLF}${dots(m.text)}${CRLF}` +
    `--${b}${CRLF}Content-Type: text/html; charset=utf-8${CRLF}Content-Transfer-Encoding: base64${CRLF}${CRLF}${html64}` +
    `--${b}--${CRLF}`;
}

type Sock = Socket | TLSSocket;

class Conversation {
  private buf = ''; private waiting: ((r: { code: number; text: string }) => void) | null = null; private failed: Error | null = null;
  constructor(public sock: Sock) { this.attach(sock); }
  attach(sock: Sock) {
    this.sock = sock;
    sock.setEncoding('utf8');
    sock.on('data', (d: string) => { this.buf += d; this.drain(); });
    sock.on('error', (e) => { this.failed = e; this.drain(); });
  }
  private drain() {
    if (!this.waiting) return;
    if (this.failed) { const w = this.waiting; this.waiting = null; w({ code: 0, text: this.failed.message }); return; }
    // a reply is complete when a line has "NNN " (space, not dash) after the code
    const lines = this.buf.split(CRLF);
    for (let i = 0; i < lines.length - 1; i++) {
      if (/^\d{3} /.test(lines[i]!) || /^\d{3}$/.test(lines[i]!)) {
        const reply = lines.slice(0, i + 1);
        this.buf = lines.slice(i + 1).join(CRLF);
        const w = this.waiting; this.waiting = null;
        w({ code: Number(lines[i]!.slice(0, 3)), text: reply.map((l) => l.slice(4)).join('\n') });
        return;
      }
    }
  }
  read(): Promise<{ code: number; text: string }> {
    return new Promise((resolve) => { this.waiting = resolve; this.drain(); });
  }
  async cmd(line: string, expect: number[], what = line.split(' ')[0]!): Promise<{ code: number; text: string }> {
    this.sock.write(line + CRLF);
    const r = await this.read();
    if (!expect.includes(r.code)) throw new Error(`SMTP ${what} refused: ${r.code} ${r.text.slice(0, 200)}`);
    return r;
  }
}

/** smtps://user:pass@host:465 or smtp://user:pass@host:587 (STARTTLS required) or smtp://127.0.0.1:25 (loopback, no auth). */
export function smtpMailer(url: string, from: string, opts: { timeoutMs?: number; tlsServername?: string; ca?: string; replyTo?: string } = {}): Mailer {
  const u = new URL(url);
  if (u.protocol !== 'smtps:' && u.protocol !== 'smtp:') throw new Error('mail URL must start with smtps:// or smtp://');
  const implicit = u.protocol === 'smtps:';
  const port = Number(u.port || (implicit ? 465 : 587));
  const host = u.hostname;
  const user = decodeURIComponent(u.username), pass = decodeURIComponent(u.password);
  const loopback = host === '127.0.0.1' || host === '::1' || host === 'localhost';
  if (!implicit && user && u.searchParams.get('starttls') === 'no') throw new Error('credentials are never sent without TLS');
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const servername = opts.tlsServername ?? host;

  return {
    from, ...(opts.replyTo ? { replyTo: opts.replyTo } : {}),
    async send(m: Mail) {
      const fromAddr = from.match(/<([^>]+)>/)?.[1] ?? from;
      if (/[\r\n<>]/.test(m.to)) throw new Error('bad recipient');
      const sock: Sock = implicit
        ? tlsConnect({ host, port, servername, ...(opts.ca ? { ca: opts.ca } : {}) })
        : tcp({ host, port });
      sock.setTimeout(timeoutMs, () => sock.destroy(new Error('SMTP timeout')));
      const c = new Conversation(sock);
      try {
        const hello = await c.read();
        if (hello.code !== 220) throw new Error(`SMTP greeting: ${hello.code} ${hello.text.slice(0, 200)}`);
        let ehlo = await c.cmd('EHLO tengvori-studio', [250], 'EHLO');
        if (!implicit) {
          const wantTls = !(loopback && !user && u.searchParams.get('starttls') === 'no');
          if (wantTls) {
            if (!/STARTTLS/i.test(ehlo.text)) throw new Error('the server does not offer STARTTLS');
            await c.cmd('STARTTLS', [220]);
            sock.removeAllListeners('data'); sock.removeAllListeners('error');
            const secured = tlsConnect({ socket: sock as Socket, servername, ...(opts.ca ? { ca: opts.ca } : {}) });
            await new Promise<void>((resolve, reject) => { secured.once('secureConnect', () => resolve()); secured.once('error', reject); });
            c.attach(secured);
            ehlo = await c.cmd('EHLO tengvori-studio', [250], 'EHLO');
          } else if (user) throw new Error('credentials are never sent without TLS');
        }
        if (user) {
          if (/AUTH[ =][^\n]*PLAIN/i.test(ehlo.text)) await c.cmd('AUTH PLAIN ' + Buffer.from(`\0${user}\0${pass}`).toString('base64'), [235], 'AUTH');
          else if (/AUTH[ =][^\n]*LOGIN/i.test(ehlo.text)) {
            await c.cmd('AUTH LOGIN', [334], 'AUTH');
            await c.cmd(Buffer.from(user).toString('base64'), [334], 'AUTH');
            await c.cmd(Buffer.from(pass).toString('base64'), [235], 'AUTH');
          } else throw new Error('the server offers no supported AUTH method');
        }
        await c.cmd(`MAIL FROM:<${fromAddr}>`, [250], 'MAIL');
        await c.cmd(`RCPT TO:<${m.to}>`, [250, 251], 'RCPT');
        await c.cmd('DATA', [354]);
        await c.cmd(compose(from, m, opts.replyTo) + '.', [250], 'DATA');
        await c.cmd('QUIT', [221, 250]).catch(() => undefined);
      } finally { c.sock.destroy(); }
    },
  };
}

/** Send and record the outcome; never throws (account flows must not reveal or depend on mail delivery). */
export async function deliver(db: Db, mailer: Mailer | undefined, m: Mail): Promise<boolean> {
  if (!mailer) return false;
  // permanent bounces and complaints are never mailed again (filled from the provider's webhook)
  if (db.prepare('SELECT 1 FROM mail_suppressed WHERE recipient = ?').get(m.to)) {
    db.prepare('INSERT INTO mail_log (kind, recipient, at, result) VALUES (?, ?, ?, ?)').run(m.kind, m.to, now(), 'suppressed (earlier bounce or complaint)');
    return false;
  }
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await mailer.send(m);
      db.prepare('INSERT INTO mail_log (kind, recipient, at, result) VALUES (?, ?, ?, ?)').run(m.kind, m.to, now(), attempt === 1 ? 'sent' : `sent (attempt ${attempt})`);
      return true;
    } catch (e) {
      const why = (e as Error).message.replace(/AUTH PLAIN \S+/g, 'AUTH PLAIN [secret]').slice(0, 200);
      if (attempt === 3) {
        db.prepare('INSERT INTO mail_log (kind, recipient, at, result) VALUES (?, ?, ?, ?)').run(m.kind, m.to, now(), 'failed: ' + why);
        console.error(new Date().toISOString(), `mail (${m.kind}) failed:`, why);
        return false;
      }
      await new Promise((r) => setTimeout(r, attempt * 400));
    }
  }
  return false;
}

/** A verified delivery event from the mail provider. Permanent bounces and spam complaints put the address on the
 *  suppression list; every event is logged (kind, recipient, result — never content). Returns what happened. */
export function applyMailEvent(db: Db, ev: { type?: string; data?: { to?: string[]; bounce?: { type?: string } } }): string {
  const to = (ev.data?.to ?? []).filter((x) => typeof x === 'string' && x.length < 255);
  const type = String(ev.type ?? '');
  const permanent = type === 'email.complained' || (type === 'email.bounced' && !/transient|temporary/i.test(ev.data?.bounce?.type ?? ''));
  for (const r of to) {
    db.prepare('INSERT INTO mail_log (kind, recipient, at, result) VALUES (?, ?, ?, ?)').run('provider-event', r, now(), `${type}${ev.data?.bounce?.type ? ' (' + ev.data.bounce.type + ')' : ''}`.slice(0, 120));
    if (permanent) db.prepare('INSERT INTO mail_suppressed (recipient, reason, at) VALUES (?, ?, ?) ON CONFLICT(recipient) DO NOTHING').run(r, type, now());
  }
  return permanent ? `suppressed ${to.length}` : 'logged';
}
