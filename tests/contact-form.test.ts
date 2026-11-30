import assert from 'node:assert/strict';
import { describe, test, beforeEach, afterEach } from 'node:test';
import { NextRequest } from 'next/server';
import { clearRateLimitStoreForTests } from '@/lib/adminAuth';

describe('Contact Us API & Delivery Safeguards', () => {
  const originalGmailUser = process.env.GMAIL_USER;
  const originalGmailPass = process.env.GMAIL_APP_PASSWORD;
  const originalSmtpUser = process.env.SMTP_USER;
  const originalSmtpPass = process.env.SMTP_PASS;

  beforeEach(() => {
    clearRateLimitStoreForTests();
  });

  afterEach(() => {
    clearRateLimitStoreForTests();
    process.env.GMAIL_USER = originalGmailUser;
    process.env.GMAIL_APP_PASSWORD = originalGmailPass;
    process.env.SMTP_USER = originalSmtpUser;
    process.env.SMTP_PASS = originalSmtpPass;
  });

  test('1. Rejects malformed email address with 400', async () => {
    const { POST } = await import('@/app/api/contact/route');
    const req = new NextRequest('http://localhost:3000/api/contact', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': '198.51.100.11',
      },
      body: JSON.stringify({
        name: 'Sarah Jenkins',
        email: 'invalid@domain',
        phone: '07969559746',
        message: 'Need 500 business cards today.',
      }),
    });

    const res = await POST(req);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.match(body.error, /valid email/i);
  });

  test('2. Returns 502 instead of fake 200 success when both Firestore and SMTP delivery fail', async () => {
    delete process.env.GMAIL_USER;
    delete process.env.GMAIL_APP_PASSWORD;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;

    const { POST } = await import('@/app/api/contact/route');
    const req = new NextRequest('http://localhost:3000/api/contact', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': '198.51.100.12',
      },
      body: JSON.stringify({
        name: 'Sarah Jenkins',
        email: 'sarah@example.com',
        phone: '07969559746',
        subject: 'General Enquiry',
        message: 'Please quote 1000 A5 flyers.',
      }),
    });

    const res = await POST(req);
    assert.equal(res.status, 502);
    const body = await res.json();
    assert.equal(body.success, false);
    assert.equal(body.emailSent, false);
  });
});
