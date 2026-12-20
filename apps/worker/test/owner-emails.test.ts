import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { signInEmail } from '../src/auth-email.ts';
import { priceAlertEmail } from '../src/alert-email.ts';
import { feedbackEmail, sessionExpiryEmail, signupEmail } from '../src/owner-emails.ts';

const origin = 'https://tape.example';

test('every email is the same layout: logo, card, a button and a footer', () => {
  const emails = [
    signInEmail(origin + '/api/auth/callback/email?token=t'),
    priceAlertEmail({ eventTitle: 'E', side: 'ask', ticketType: null, direction: 'below', targetCents: 5000, valueCents: 4800, observedAt: '2026-12-15T18:00:00Z', timeZone: 'America/New_York', url: origin + '/events/e' }),
    feedbackEmail({ origin, from: 'a@example.test', userId: 'u1', message: 'hi' }),
    signupEmail({ origin, email: 'a@example.test', total: 3 }),
    sessionExpiryEmail({ origin, checkedAt: '2026-12-15T18:00:00.000Z' })
  ];
  for (const { html } of emails) {
    assert.match(html, /src="https:\/\/tape\.example\/tape-logo\.png"/);
    assert.match(html, /<a href="[^"]+" style="display:block/);
    assert.match(html, /max-width:420px/);
  }
});

test('price alert subjects keep the event title, including its own colons', () => {
  const email = (eventTitle: string) => priceAlertEmail({
    eventTitle, side: 'bid', ticketType: null, direction: 'above', targetCents: 5300, valueCents: 5300,
    observedAt: '2026-12-15T18:00:00Z', timeZone: 'America/New_York', url: origin + '/events/lyny', notificationId: 'notice'
  });
  const normalTitle = email('LYNY');
  assert.equal(normalTitle.subject, 'Tape alert for LYNY: best bid is $53.00');

  const colonTitle = email('LYNY: Championship');
  assert.equal(colonTitle.subject, 'Tape alert for LYNY: Championship: best bid is $53.00');
  assert.equal(colonTitle.text.split('\n')[0], 'LYNY: Championship: best bid is $53.00');
  assert.ok(colonTitle.html.includes('LYNY: Championship: your alert, best bid at or above $53.00, was reached.'));
});

test('what a person typed is escaped in the HTML and kept as written in the text', () => {
  const message = '<script>alert(1)</script> & "quotes"\nsecond line';
  const mail = feedbackEmail({ origin, from: 'a+b@example.test', userId: 'u1', message });
  assert.ok(!mail.html.includes('<script>'));
  assert.match(mail.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; &quot;quotes&quot;\nsecond line/);
  assert.match(mail.html, /white-space:pre-wrap/);
  assert.equal(mail.text, `From: a+b@example.test\nUser ID: u1\n\n${message}`);
  assert.equal(mail.subject, 'Tape feedback');
  assert.match(mail.html, /href="mailto:a%2Bb%40example\.test\?subject=Re%3A%20Tape%20feedback"/);
  const hostile = signupEmail({ origin, email: '"><img src=x>@example.test', total: null });
  assert.ok(!hostile.html.includes('<img src=x>'));
});

test('the sign-up email keeps its subject and text, with and without a count', () => {
  const counted = signupEmail({ origin, email: 'new@example.test', total: 2 });
  assert.equal(counted.subject, 'New Tape sign-up (2 total)');
  assert.equal(counted.text, 'new@example.test just signed up for Tape.\n\nThat is 2 users in total.');
  assert.match(counted.html, /Users in total/);
  assert.match(counted.html, /href="https:\/\/tape\.example\/admin\/users"/);
  const uncounted = signupEmail({ origin, email: 'new@example.test', total: null });
  assert.equal(uncounted.subject, 'New Tape sign-up');
  assert.ok(!uncounted.html.includes('Users in total'));
  assert.match(uncounted.html, /new@example.test just signed up/);
});

test('the session email links to the CrowdVolt connection settings only when the app has a public address', () => {
  const linked = sessionExpiryEmail({ origin, checkedAt: 'now' });
  assert.match(linked.html, /href="https:\/\/tape\.example\/settings\/crowdvolt"/);
  assert.match(linked.text, /https:\/\/tape\.example\//);
  const unlinked = sessionExpiryEmail({ origin: null, checkedAt: 'now' });
  assert.ok(!unlinked.html.includes('Open settings'));
  assert.ok(!unlinked.text.includes('http'));
});
