import { runCommand } from "../utils/process";

interface FirebaseLoginListResponse {
  status: string;
  result?: Array<{
    user?: {
      email?: string;
    };
    tokens?: {
      access_token?: string;
      refresh_token?: string;
      expires_at?: number;
    };
  }>;
}

export interface FirebaseCliAuthState {
  loggedIn: boolean;
  email?: string;
  accessToken?: string;
  refreshToken?: string;
}

export async function firebaseLogin(): Promise<number> {
  const result = await runCommand("npx", ["-y", "firebase-tools@latest", "login"], {
    inheritStdio: true
  });
  return result.code;
}

export async function getFirebaseCliAuthState(): Promise<FirebaseCliAuthState> {
  const result = await runCommand("npx", ["-y", "firebase-tools@latest", "login:list", "--json"]);
  if (result.code !== 0) {
    return { loggedIn: false };
  }

  try {
    const parsed = JSON.parse(result.stdout) as FirebaseLoginListResponse;
    const account = parsed.result?.[0];
    return {
      loggedIn: Boolean(account?.tokens?.access_token),
      email: account?.user?.email,
      accessToken: account?.tokens?.access_token,
      refreshToken: account?.tokens?.refresh_token
    };
  } catch {
    return { loggedIn: false };
  }
}
