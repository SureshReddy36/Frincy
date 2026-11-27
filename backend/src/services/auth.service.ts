import { AuthRepository } from '../repositories/auth.repository';
import { hashData, compareData, generateRecoveryCode } from '../utils/crypto.util';
import { generateAccessToken, generateRefreshToken, verifyRefreshToken } from '../utils/jwt.util';

export class AuthService {
  private repository: AuthRepository;

  constructor() {
    this.repository = new AuthRepository();
  }

  async register(data: any) {
    const existing = await this.repository.findUserByEmail(data.email);
    if (existing) {
      throw Object.assign(new Error('Email already registered'), { statusCode: 400 });
    }

    const passwordHash = await hashData(data.password);
    const recoveryCode = generateRecoveryCode();
    const recoveryCodeHash = await hashData(recoveryCode);

    const user = await this.repository.createUser({
      name: data.name,
      email: data.email,
      passwordHash,
      recoveryCodeHash
    });

    await this.repository.createAuditLog(user.id, 'REGISTER', undefined, 'User registered account');

    const accessToken = generateAccessToken(user.id);
    const refreshToken = generateRefreshToken(user.id, true);
    await this.repository.storeRefreshToken(user.id, refreshToken, 365);

    return {
      accessToken,
      refreshToken,
      user: { id: user.id, email: user.email, name: user.name },
      recoveryCode, // Sent ONLY ONCE
    };
  }

  async login(data: any, ipAddress?: string, userAgent?: string) {
    const user = await this.repository.findUserByEmail(data.email);
    if (!user || !user.passwordHash) {
      throw Object.assign(new Error('No account found. Create an account.'), { statusCode: 404 });
    }

    const isValid = await compareData(data.password, user.passwordHash);
    if (!isValid) {
      await this.repository.createAuditLog(user.id, 'FAILED_LOGIN', ipAddress, 'Failed login attempt');
      throw Object.assign(new Error('Incorrect email or phone and password combo.'), { statusCode: 401 });
    }

    const accessToken = generateAccessToken(user.id);
    const refreshToken = generateRefreshToken(user.id, true);

    await this.repository.storeRefreshToken(user.id, refreshToken, 365);

    if (data.device) {
      await this.repository.upsertDeviceSession(user.id, {
        ...data.device,
        ipAddress,
        userAgent
      });
    }

    await this.repository.createAuditLog(user.id, 'LOGIN', ipAddress, 'User logged in');

    return {
      accessToken,
      refreshToken,
      user: { id: user.id, email: user.email, name: user.name },
      hasRecoveryCode: !!user.recoveryCodeHash,
    };
  }

  async refreshToken(token: string) {
    if (!token) {
      throw Object.assign(new Error('Refresh token is required'), { statusCode: 400 });
    }

    let payload: any;
    try {
      payload = verifyRefreshToken(token);
    } catch {
      throw Object.assign(new Error('Invalid or expired refresh token'), { statusCode: 401 });
    }

    const tokenRecord = await this.repository.findRefreshToken(token);
    if (!tokenRecord || tokenRecord.revoked || new Date() > tokenRecord.expiresAt) {
      throw Object.assign(new Error('Refresh token is invalid or expired'), { statusCode: 401 });
    }

    const user = await this.repository.findUserById(payload.userId);
    if (!user) {
      throw Object.assign(new Error('User not found'), { statusCode: 404 });
    }

    const newAccessToken = generateAccessToken(user.id);
    return {
      accessToken: newAccessToken,
      user: { id: user.id, email: user.email, name: user.name },
    };
  }

  async forgotPassword(data: any, ipAddress?: string) {
    const user = await this.repository.findUserByEmail(data.email);
    if (!user) {
      throw Object.assign(new Error('Invalid credentials'), { statusCode: 400 });
    }

    // Old users created before the recovery code feature will have no hash.
    // Give them a specific error code so the frontend can guide them.
    if (!user.recoveryCodeHash) {
      throw Object.assign(
        new Error('NO_RECOVERY_CODE'),
        { statusCode: 422 }
      );
    }

    const isValid = await compareData(data.recoveryCode, user.recoveryCodeHash);
    if (!isValid) {
      await this.repository.createAuditLog(user.id, 'FAILED_RECOVERY', ipAddress, 'Failed account recovery attempt');
      throw Object.assign(new Error('Invalid credentials'), { statusCode: 400 });
    }

    const passwordHash = await hashData(data.newPassword);
    await this.repository.updateUser(user.id, { passwordHash });

    await this.repository.revokeAllUserRefreshTokens(user.id);
    await this.repository.removeAllDeviceSessions(user.id);

    await this.repository.createAuditLog(user.id, 'RECOVERED_ACCOUNT', ipAddress, 'User reset password via recovery code');

    return { success: true };
  }

  async changePassword(userId: string, data: any, ipAddress?: string) {
    const user = await this.repository.findUserById(userId);
    if (!user || !user.passwordHash) throw Object.assign(new Error('User not found'), { statusCode: 404 });

    const isValid = await compareData(data.currentPassword, user.passwordHash);
    if (!isValid) {
      throw Object.assign(new Error('Invalid current password'), { statusCode: 400 });
    }

    const passwordHash = await hashData(data.newPassword);
    await this.repository.updateUser(userId, { passwordHash });

    // Assuming we want to force login everywhere else
    await this.repository.revokeAllUserRefreshTokens(userId);

    await this.repository.createAuditLog(userId, 'CHANGE_PASSWORD', ipAddress);

    return { success: true };
  }

  async getUserById(userId: string) {
    return this.repository.findUserById(userId);
  }

  async generateNewRecoveryCode(userId: string, data: any, ipAddress?: string) {
    const user = await this.repository.findUserById(userId);
    if (!user || !user.passwordHash) throw Object.assign(new Error('User not found'), { statusCode: 404 });

    const isValid = await compareData(data.currentPassword, user.passwordHash);
    if (!isValid) {
      throw Object.assign(new Error('Invalid current password'), { statusCode: 400 });
    }

    const recoveryCode = generateRecoveryCode();
    const recoveryCodeHash = await hashData(recoveryCode);
    await this.repository.updateUser(userId, { recoveryCodeHash });
    
    await this.repository.createAuditLog(userId, 'NEW_RECOVERY_CODE', ipAddress);

    return { recoveryCode };
  }

  async getActiveSessions(userId: string) {
    return this.repository.findDeviceSessions(userId);
  }

  async logoutDevice(userId: string, sessionId: string) {
    await this.repository.removeDeviceSession(sessionId, userId);
    return { success: true };
  }

  async logoutAllDevices(userId: string) {
    await this.repository.revokeAllUserRefreshTokens(userId);
    await this.repository.removeAllDeviceSessions(userId);
    return { success: true };
  }
}
