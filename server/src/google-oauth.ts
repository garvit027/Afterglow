import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';
import type { OAuthProvider } from './oauth.ts';

export type GoogleOAuthSettings = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

export function createGoogleOAuth(settings: GoogleOAuthSettings): OAuthProvider {
  const client = new OAuth2Client(settings);

  return {
    id: 'google',
    name: 'Google',
    redirectUri: settings.redirectUri,
    authorizationUrl({ state, nonce, codeChallenge }) {
      return client.generateAuthUrl({
        access_type: 'online',
        scope: ['openid', 'email', 'profile'],
        prompt: 'select_account',
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: CodeChallengeMethod.S256,
      });
    },
    async redeemCode({ code, codeVerifier }) {
      const { tokens } = await client.getToken({ code, codeVerifier });
      if (!tokens.id_token) throw new Error('Google did not return an ID token.');
      const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: settings.clientId });
      const payload = ticket.getPayload();
      if (!payload) throw new Error('Google did not return an identity.');
      return {
        subject: payload.sub,
        name: payload.name,
        email: payload.email,
        emailVerified: payload.email_verified,
        nonce: payload.nonce,
      };
    },
  };
}
