require('dotenv').config();
const express = require('express');
const cors = require('cors');
const nodemailer = require('nodemailer');

const app = express();
const PORT = Number(process.env.PORT) || 3001;
const DEFAULT_PROVIDER = (process.env.PROVIDER || 'resend').toLowerCase();

app.use(cors());
app.use(express.json({ limit: '5mb' }));

function buildFromHeader() {
  const email = process.env.FROM_EMAIL || process.env.SMTP_USER || 'onboarding@resend.dev';
  const name = process.env.FROM_NAME || 'MailFlow';
  return `"${name}" <${email}>`;
}

async function sendViaResend({ to, cc, bcc, subject, html, text, replyTo }) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey || apiKey === 're_your_api_key_here') {
    throw new Error('RESEND_API_KEY is missing in your .env file.');
  }

  const payload = {
    from: buildFromHeader(),
    to: Array.isArray(to) ? to : [to],
    subject: subject || '(No subject)',
    html: html || undefined,
    text: text || undefined,
  };
  if (cc && cc.length) payload.cc = cc;
  if (bcc && bcc.length) payload.bcc = bcc;
  if (replyTo) payload.reply_to = replyTo;

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || `Resend API error (HTTP ${res.status})`);
  }
  return { provider: 'resend', id: data.id || null };
}

async function sendViaSMTP({ to, cc, bcc, subject, html, text, replyTo }) {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass) {
    throw new Error('SMTP_HOST, SMTP_USER, and SMTP_PASS must be set in your .env file.');
  }

  const port = Number(process.env.SMTP_PORT) || 465;
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465;

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
  });

  const info = await transporter.sendMail({
    from: buildFromHeader(),
    to: Array.isArray(to) ? to.join(', ') : to,
    cc: cc && cc.length ? cc.join(', ') : undefined,
    bcc: bcc && bcc.length ? bcc.join(', ') : undefined,
    replyTo: replyTo || undefined,
    subject: subject || '(No subject)',
    html: html || undefined,
    text: text || undefined,
  });

  return { provider: 'smtp', id: info.messageId || null };
}

function parseAddressList(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.map(s => String(s).trim()).filter(Boolean);
  return String(value).split(',').map(s => s.trim()).filter(Boolean);
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    provider: DEFAULT_PROVIDER,
    configured: {
      resend: Boolean(process.env.RESEND_API_KEY && process.env.RESEND_API_KEY !== 're_your_api_key_here'),
      smtp: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS),
    },
  });
});

app.post('/api/send', async (req, res) => {
  try {
    const to = parseAddressList(req.body.to);
    const cc = parseAddressList(req.body.cc);
    const bcc = parseAddressList(req.body.bcc);
    const subject = (req.body.subject || '').trim();
    const html = req.body.html || '';
    const text = req.body.text || '';
    const replyTo = (req.body.replyTo || '').trim();
    const provider = (req.body.provider || DEFAULT_PROVIDER).toLowerCase();

    if (!to.length) {
      return res.status(400).json({ ok: false, error: 'At least one recipient (to) is required.' });
    }

    const message = { to, cc, bcc, subject, html, text, replyTo };
    const result = provider === 'smtp'
      ? await sendViaSMTP(message)
      : await sendViaResend(message);

    res.json({ ok: true, ...result });
  } catch (err) {
    console.error('Send error:', err.message);
    res.status(500).json({ ok: false, error: err.message || 'Failed to send email.' });
  }
});

app.listen(PORT, () => {
  console.log(`MailFlow backend running on http://localhost:${PORT} (default provider: ${DEFAULT_PROVIDER})`);
});
