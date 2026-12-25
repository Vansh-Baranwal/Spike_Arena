import { createHash, randomBytes } from 'node:crypto';

export interface GoogleClient {
  id: string;
  /** Google asks desktop apps for this too, and does not treat it as a secret there. It stays out of git all the same. */
  secret: string;
}

export interface Person {
  name: string;
  email: string;
  picture: string;
}

export type PostForm = (url: string, form: Record<string, string>) => Promise<{ ok: boolean; body: unknown }>;

export const postForm: PostForm = async (url, form) => {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString(), signal: AbortSignal.timeout(20_000) });
  return { ok: res.ok, body: await res.json().catch(() => ({})) };
};

const token = (): string => randomBytes(32).toString('base64url');
const LIFETIME_MS = 10 * 60_000;

interface Attempt {
  state: string;
  nonce: string;
  verifier: string;
  redirect: string;
  at: number;
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Google sign-in for an app on this computer: the browser comes back to 127.0.0.1, and PKCE ties the answer to the question. */
export class GoogleSignIn {
  private attempt: Attempt | undefined;

  constructor(
    private readonly client: GoogleClient,
    private readonly post: PostForm = postForm,
    private readonly now: () => number = Date.now,
  ) {}

  /** The Google page to send the person to. */
  begin(port: number): string {
    const a: Attempt = { state: token(), nonce: token(), verifier: token(), redirect: `http://127.0.0.1:${port}/auth/google`, at: this.now() };
    this.attempt = a;
    const query = new URLSearchParams({
      client_id: this.client.id,
      redirect_uri: a.redirect,
      response_type: 'code',
      scope: 'openid email profile',
      state: a.state,
      nonce: a.nonce,
      code_challenge: createHash('sha256').update(a.verifier).digest('base64url'),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${query}`;
  }

  /** Google's answer. Only who the person is gets used; the tokens are thrown away. */
  async finish(query: URLSearchParams): Promise<Person> {
    const a = this.attempt;
    this.attempt = undefined; // an answer counts once
    if (!a || this.now() - a.at > LIFETIME_MS || query.get('state') !== a.state) throw new Error('This sign-in has expired. Start it again.');
    const code = query.get('code');
    if (!code) throw new Error('Google sign-in was cancelled.');
    const res = await this.post('https://oauth2.googleapis.com/token', {
      client_id: this.client.id,
      client_secret: this.client.secret,
      code,
      code_verifier: a.verifier,
      grant_type: 'authorization_code',
      redirect_uri: a.redirect,
    });
    const idToken = text((res.body as { id_token?: unknown }).id_token);
    if (!res.ok || !idToken) throw new Error('Google did not confirm the sign-in. Try again.');
    return this.personIn(idToken, a.nonce);
  }

  /** The token came straight from Google over TLS, so its content is checked and its signature need not be. */
  private personIn(idToken: string, nonce: string): Person {
    const claims = JSON.parse(Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
    const fromGoogle = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com';
    if (!fromGoogle || claims.aud !== this.client.id || claims.nonce !== nonce || Number(claims.exp) * 1000 < this.now()) throw new Error('Google sent an answer that does not belong to this sign-in.');
    return { name: text(claims.name) || text(claims.email), email: text(claims.email), picture: text(claims.picture) };
  }
}
