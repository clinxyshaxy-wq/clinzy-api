import { Router } from 'express';
import { createCipheriv, createHash, randomBytes } from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';

export const boostTikTokOAuthRouter = Router();

const tokenStore = db.collection('integration_secrets').doc('tiktok_business');

function encryptToken(value: string, keyMaterial: string) {
  const key = createHash('sha256').update(keyMaterial, 'utf8').digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64')
  };
}

function page(res: any, status: number, heading: string, message: string) {
  return res.status(status).type('html').send(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>CLINZY BOOST · TikTok connection</title><body style="margin:0;background:#080d1b;color:#eef3ff;font:16px system-ui;display:grid;min-height:100vh;place-items:center">' +
    '<main style="max-width:520px;margin:24px;padding:28px;border:1px solid #263451;border-radius:18px;background:#111a2d">' +
    '<h1 style="font-size:22px">' + heading + '</h1><p style="line-height:1.6;color:#c3cde0">' + message + '</p>' +
    '<p style="color:#8ea0bd;font-size:13px">You can close this page and return to CLINZY.</p></main></body></html>'
  );
}

// TikTok for Business app redirect URI:
// https://clinzy-api.onrender.com/v1/boost/tiktok/callback
boostTikTokOAuthRouter.get('/callback', async (req, res) => {
  const authCode = String(req.query.auth_code || req.query.code || '').trim();
  const tiktokError = String(req.query.error || '').trim();
  if (tiktokError) {
    return page(res, 400, 'TikTok authorization was not completed', 'TikTok returned an authorization error. Return to CLINZY and try connecting again.');
  }
  if (!authCode || authCode.length > 2048) {
    return page(res, 400, 'Authorization code missing', 'TikTok did not return an authorization code. Start the authorization process again from TikTok for Business.');
  }

  const appId = process.env.TIKTOK_BUSINESS_APP_ID;
  const appSecret = process.env.TIKTOK_BUSINESS_APP_SECRET;
  const encryptionKey = process.env.TIKTOK_TOKEN_ENCRYPTION_KEY;
  if (!appId || !appSecret || !encryptionKey || encryptionKey.length < 32) {
    return page(res, 503, 'CLINZY connection is not configured yet', 'The CLINZY server is missing its TikTok app credentials or token-encryption key. Ask the CLINZY administrator to finish the server configuration, then authorize again.');
  }

  try {
    const response = await fetch('https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ app_id: appId, secret: appSecret, auth_code: authCode })
    });
    const result: any = await response.json();
    if (!response.ok || Number(result?.code) !== 0 || !result?.data?.access_token) {
      console.error('CLINZY TikTok token exchange failed:', {
        httpStatus: response.status,
        code: result?.code,
        message: String(result?.message || 'Unknown TikTok response').slice(0, 300),
        requestId: result?.request_id
      });
      return page(res, 502, 'TikTok could not complete the connection', 'TikTok did not issue an access token. The authorization code may have expired, already been used, or the app credentials may not match. Start authorization again after checking the app settings.');
    }

    const data = result.data;
    const encryptedAccessToken = encryptToken(String(data.access_token), encryptionKey);
    const encryptedRefreshToken = data.refresh_token
      ? encryptToken(String(data.refresh_token), encryptionKey)
      : null;

    await tokenStore.set({
      provider: 'tiktok_business',
      appId,
      accessToken: encryptedAccessToken,
      refreshToken: encryptedRefreshToken,
      advertiserIds: Array.isArray(data.advertiser_ids) ? data.advertiser_ids.map((id: unknown) => String(id)) : [],
      scopes: Array.isArray(data.scope) ? data.scope : [],
      connectedAt: FieldValue.serverTimestamp(),
      tokenReceivedAt: new Date().toISOString(),
      status: 'connected'
    }, { merge: true });

    return page(res, 200, 'CLINZY BOOST connected to TikTok', 'TikTok approved the connection and CLINZY securely stored the access credentials. The next step is to verify the authorized ad account and finish the campaign integration.');
  } catch (error) {
    console.error('CLINZY TikTok callback error:', error);
    return page(res, 500, 'Connection could not be completed', 'A server error occurred while processing the TikTok authorization. Please try again later.');
  }
});
