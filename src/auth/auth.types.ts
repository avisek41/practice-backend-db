export interface AccessTokenPayload {
  sub: number;
  email: string;
  sid?: string;
  type?: 'access' | 'refresh';
}

export interface RefreshTokenPayload {
  sub: number;
  email: string;
  jti: string;
  familyId: string;
  type?: 'access' | 'refresh';
}
