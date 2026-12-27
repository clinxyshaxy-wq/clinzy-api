
async function sendVerificationEmail(
  email: string,
  firstName: string,
  code: string
): Promise<void> {
  const apiKey = process.env.BREVO_API_KEY;

  const senderEmail =
    process.env.BREVO_SENDER_EMAIL || process.env.SMTP_USER;

  const senderName =
    process.env.EMAIL_FROM_NAME || 'CLINZY NUMBERS';

  if (!apiKey) {
    throw new Error('BREVO_API_KEY_NOT_CONFIGURED');
  }

  if (!senderEmail) {
    throw new Error('BREVO_SENDER_EMAIL_NOT_CONFIGURED');
  }

  const safeFirstName = escapeHtml(firstName);

  const response = await fetch(
    'https://api.brevo.com/v3/smtp/email',
    {
      method: 'POST',
      headers: {
        'accept': 'application/json',
        'api-key': apiKey,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        sender: {
          name: senderName,
          email: senderEmail
        },
        to: [
          {
            email,
            name: firstName
          }
        ],
        subject: 'Your CLINZY NUMBERS verification code',
        textContent: `Hello ${firstName},

Your CLINZY NUMBERS verification code is:

${code}

This code expires in 10 minutes.

If you did not request this code, you can ignore this email.

CLINZY NUMBERS`,
        htmlContent: `
          <div style="font-family:Arial,sans-serif;background:#080d1b;padding:30px;color:#ffffff">
            <div style="max-width:480px;margin:auto;background:#111a2d;padding:28px;border-radius:16px">
              <h2 style="color:#ffffff">CLINZY NUMBERS</h2>
              <p>Hello ${safeFirstName},</p>
              <p>Your email verification code is:</p>
              <div style="background:#080d1b;padding:20px;text-align:center;border-radius:12px">
                <strong style="font-size:32px;letter-spacing:8px;color:#8b9cff">${code}</strong>
              </div>
              <p style="color:#aab5ca">This code expires in 10 minutes.</p>
              <p style="color:#aab5ca">If you did not request this code, ignore this email.</p>
              <p style="color:#aab5ca">CLINZY NUMBERS</p>
            </div>
          </div>
        `
      }),
      signal: AbortSignal.timeout(15000)
    }
  );

  if (!response.ok) {
    const errorBody = await response.text();

    console.error(
      'Brevo email API error:',
      response.status,
      errorBody
    );

    throw new Error(`BREVO_API_ERROR_${response.status}`);
  }
}
