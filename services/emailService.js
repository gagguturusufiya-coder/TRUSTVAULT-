
const nodemailer = require('nodemailer');
const { getEnv } = require('../config/env');

let transporter = null;

function getTransporter() {
  const env = getEnv();

  if (!env.SMTP_USER || !env.SMTP_PASS) {
    throw new Error('SMTP email configuration is missing');
  }

  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: {
        user: env.SMTP_USER,
        pass: env.SMTP_PASS,
      },
    });
  }

  return transporter;
}

async function sendPasswordResetEmail({ to, resetUrl }) {
  if (!to || !resetUrl) {
    throw new Error('Recipient email and reset URL are required');
  }

  const env = getEnv();
  const mailer = getTransporter();

  return mailer.sendMail({
    from: `"TrustVault" <${env.SMTP_USER}>`,
    to,
    subject: 'Reset your TrustVault password',
    text: `You requested a password reset for your TrustVault account.

Use this link to reset your password:
${resetUrl}

This link expires in 15 minutes. If you did not request this, you can ignore this email.`,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;padding:24px;color:#081854">
        <h2>TrustVault Password Reset</h2>
        <p>You requested a password reset for your TrustVault account.</p>
        <p>
          <a href="${resetUrl}"
             style="display:inline-block;padding:12px 20px;background:#6334FA;color:white;text-decoration:none;border-radius:6px">
            Reset Password
          </a>
        </p>
        <p>This link expires in 15 minutes.</p>
        <p>If you did not request this, you can ignore this email.</p>
      </div>
    `,
  });
}

module.exports = {
  sendPasswordResetEmail,
};
