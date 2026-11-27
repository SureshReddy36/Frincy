import jwt from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET || 'supersecretfallbackkey123';
const REFRESH_SECRET = process.env.REFRESH_SECRET || 'supersecretrefreshkey456';

export interface JwtPayload {
  userId: string;
}

export const generateAccessToken = (userId: string): string => {
  // 365-day access token: device never logs out until user explicitly logs out
  return jwt.sign({ userId }, JWT_SECRET, { expiresIn: '365d' });
};

export const generateRefreshToken = (userId: string, isRememberMe: boolean = true): string => {
  // 365-day refresh token
  return jwt.sign({ userId }, REFRESH_SECRET, { expiresIn: '365d' });
};

export const verifyAccessToken = (token: string): JwtPayload => {
  return jwt.verify(token, JWT_SECRET) as JwtPayload;
};

export const verifyRefreshToken = (token: string): JwtPayload => {
  return jwt.verify(token, REFRESH_SECRET) as JwtPayload;
};
