import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { UsersService } from '../users/users.service';
import { JwtService } from '@nestjs/jwt';
import Bcrypt from '@src/@infra/encrypt/bcrypt';
import EncryptPassword from '@src/@infra/encrypt/encrypt.interface';
import { UserResponseDto } from '@src/users/dtos/user-response.dto';
import { StudentFactory } from '@src/users/user.factory';
import { UserRepository } from '@src/@infra/repository/user/user.repository';
import { RegisterPersonalDto } from './dtos/register-personal.dto';
import { SessionsService } from './sessions/sessions.service';
import { USER_TYPE } from '@src/users/enum/user.type';

const androidRoles = new Set<string>([USER_TYPE.STUDENT, USER_TYPE.PERSONAL]);

@Injectable()
export class AuthService {
  private encrypt: EncryptPassword;
  private readonly dummyHash: Promise<string>;
  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
    private userRepository: UserRepository,
    private sessions: SessionsService,
  ) {
    this.encrypt = new Bcrypt();
    this.dummyHash = this.encrypt.encrypt(randomBytes(32).toString('hex'));
  }

  async login(email: string, password: string, android = false) {
    const user = await this.userRepository.findByEmailWithPassword(email);
    const compared = await this.encrypt.compare(password, user?.password || await this.dummyHash);
    if (!user?.password || user.blocked || !compared || (android && !androidRoles.has(user.type))) {
      throw new UnauthorizedException("invalid credentials");
    }
    return this.createSession(StudentFactory.create(user), user.session_version, android);
  }

  async registerPersonal(data: RegisterPersonalDto, android = false) {
    if (Buffer.byteLength(data.password, 'utf8') > 72) {
      throw new BadRequestException('A senha deve ter no máximo 72 bytes.');
    }
    const name = data.name.trim();
    if (name.length < 5) throw new BadRequestException('Informe seu nome completo.');
    const user = await this.usersService.createPersonal({ ...data, name }, false);
    return this.createSession(user, undefined, android);
  }

  private async createSession(user: UserResponseDto, version?: string, android = false) {
    const session = await this.sessions.start(user.id, version, android);
    return {
      ...this.sessionResponse(user, session.id, version), refresh: session.refresh, expiresAt: session.expiresAt,
    };
  }

  private sessionResponse(user: UserResponseDto, sid: string, version?: string) {
    return {
      access_token: this.jwtService.sign({ sub: user.id, sid, ver: version }),
      user,
    };
  }

  async refresh(refresh: string | undefined, android = false) {
    const session = await this.sessions.findByRefresh(refresh, android);
    const account = session && await this.usersService.findSessionUser(session.user_id);
    if (!account || account.blocked || account.session_version !== session.user_version ||
      (android && !androidRoles.has(account.type))) throw new UnauthorizedException();
    const { session_version, ...user } = account;
    return this.sessionResponse(user, session._id, session_version);
  }

  async logout(refresh?: string, bearer?: string, android = false): Promise<void> {
    const session = await this.sessions.findByRefresh(refresh, android);
    if (session) await this.sessions.end(session._id);
    const [scheme, token] = bearer?.split(' ') ?? [];
    if (scheme !== 'Bearer' || !token) return;
    let sid: unknown;
    try { sid = (await this.jwtService.verifyAsync(token)).sid; } catch { return; }
    if (typeof sid === 'string' && sid !== session?._id) await this.sessions.end(sid);
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    password: string,
    confirmation: string,
  ): Promise<{ message: string }> {
    if (!currentPassword) {
      throw new BadRequestException('Informe a senha atual.');
    }
    if (!password || password.length < 8) {
      throw new BadRequestException('A nova senha deve ter pelo menos 8 caracteres.');
    }
    if (password !== confirmation) {
      throw new BadRequestException('As senhas não coincidem.');
    }
    if (Buffer.byteLength(password, 'utf8') > 72) {
      throw new BadRequestException('A senha deve ter no máximo 72 bytes.');
    }

    const user = await this.userRepository.findPasswordForChange(userId);
    const currentPasswordMatches = user?.password
      ? await this.encrypt.compare(currentPassword, user.password)
      : false;
    if (!currentPasswordMatches) {
      throw new BadRequestException('A senha atual está incorreta.');
    }
    if (user.password_change_pending && await this.encrypt.compare(password, user.password)) {
      throw new BadRequestException('Escolha uma senha diferente da atual.');
    }

    const changed = await this.usersService.changePassword(userId, user.password, password);
    if (!changed) {
      throw new BadRequestException('Não foi possível redefinir a senha.');
    }

    return { message: 'Senha redefinida com sucesso.' };
  }

  async redeemAccessLink(token: string, password: string, confirmation: string, accountType?: USER_TYPE) {
    if (Buffer.byteLength(password, 'utf8') > 72) throw new BadRequestException('A senha deve ter no máximo 72 bytes.');
    if (password !== confirmation) throw new BadRequestException('As senhas não coincidem.');
    if (!await this.usersService.redeemAccessLink(token, password, accountType)) {
      throw new BadRequestException('Este link expirou ou já foi utilizado. Solicite um novo link.');
    }
    return { message: 'Senha definida com sucesso.' };
  }

  async getProfile(userId: string) {
    return (await this.usersService.findById(userId)) ?? {};
  }
}
