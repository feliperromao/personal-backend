import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { UsersService } from '../users/users.service';
import { JwtService } from '@nestjs/jwt';
import Bcrypt from '@src/@infra/encrypt/bcrypt';
import EncryptPassword from '@src/@infra/encrypt/encrypt.interface';
import { UserResponseDto } from '@src/users/dtos/user-response.dto';
import { StudentFactory } from '@src/users/user.factory';
import { UserRepository } from '@src/@infra/repository/user/user.repository';
import { RegisterPersonalDto } from './dtos/register-personal.dto';

@Injectable()
export class AuthService {
  private encrypt: EncryptPassword;
  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
    private userRepository: UserRepository,
  ) {
    this.encrypt = new Bcrypt();
  }

  async login(email: string, password: string) {
    const user = await this.userRepository.findByEmailWithPassword(email);
    if (!user?.password || user.blocked) {
      throw new UnauthorizedException("invalid credentials");
    }
    const compared = await this.encrypt.compare(password, user.password);
    if (!compared){
      throw new UnauthorizedException("invalid credentials");
    }
    return this.createSession(StudentFactory.create(user), user.session_version);
  }

  async registerPersonal(data: RegisterPersonalDto) {
    if (Buffer.byteLength(data.password, 'utf8') > 72) {
      throw new BadRequestException('A senha deve ter no máximo 72 bytes.');
    }
    const name = data.name.trim();
    if (name.length < 5) throw new BadRequestException('Informe seu nome completo.');
    const user = await this.usersService.createPersonal({ ...data, name }, false);
    return this.createSession(user);
  }

  private createSession(user: UserResponseDto, version?: string) {
    const payload = { email: user.email, sub: user.id, ver: version };
    return {
      access_token: this.jwtService.sign(payload),
      user,
    };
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

  async redeemAccessLink(token: string, password: string, confirmation: string) {
    if (Buffer.byteLength(password, 'utf8') > 72) throw new BadRequestException('A senha deve ter no máximo 72 bytes.');
    if (password !== confirmation) throw new BadRequestException('As senhas não coincidem.');
    if (!await this.usersService.redeemAccessLink(token, password)) {
      throw new BadRequestException('Este link expirou ou já foi utilizado. Solicite um novo link.');
    }
    return { message: 'Senha definida com sucesso.' };
  }

  async getProfile(userId: string) {
    return (await this.usersService.findById(userId)) ?? {};
  }
}
