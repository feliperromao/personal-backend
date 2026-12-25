import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { UserRepository } from '../@infra/repository/user/user.repository';
import { StudentDto } from './dtos/student.dto';
import EncryptPassword from '@src/@infra/encrypt/encrypt.interface';
import Bcrypt from '@src/@infra/encrypt/bcrypt';
import { PersonalDto } from './dtos/personal.dto';
import { USER_TYPE } from '@src/users/enum/user.type';
import { StudentResponseDto, UserResponseDto } from './dtos/user-response.dto';
import { StudentFactory } from './user.factory';
import { SubscriptionRepository } from '@src/@infra/repository/subscriptions/subscription.repository';
import { Subscription } from '@src/subscriptions/subscription.entity';
import SubscriptionFactory from '@src/subscriptions/subscription.factory';
import { isCheckoutLocked } from './personal-checkout';
import { activeSubscriptionId } from './personal-plan-trial';
import { StudentAnamnesisInput } from '@src/students/input/student-anamnesis.input';
import { prepareStudentAnamnesis, StudentAnamnesis } from '@src/students/student-anamnesis';
import { StudentMeasurementInput } from '@src/students/input/student-measurement.input';
import { prepareStudentMeasurement, StudentMeasurement } from '@src/students/student-measurement';

@Injectable()
export class UsersService {
  private encrypt: EncryptPassword;
  constructor(
    private readonly repository: UserRepository,
    private readonly subscriptionRepository: SubscriptionRepository,
  ) {
    this.encrypt = new Bcrypt();
  }

  async findAll() {
    return await this.repository.findAll();
  }

  async getAllPersonals() {
    const result = await this.repository.getAllPersonals();
    return result.map(personal => StudentFactory.create(personal));
  }

  async listAllByPersonal(personal_id: string) {
    const result = await this.repository.listAllByPersonal(personal_id);
    return result.map(student => StudentFactory.create(student))
  }

  async getByPersonal(personal_id: string, search = '', page = 1, limit = 10): Promise<{ total: number; data: StudentResponseDto[] }> {
    const { total, data } = await this.repository.getByPersonal(personal_id, search, page, limit);
    return { total, data: data.map(student => StudentFactory.create(student)) };
  }

  async findById(id: string): Promise<UserResponseDto | null> {
    const model = await this.repository.findById(id);
    if (!model) return null;
    return StudentFactory.create(model);
  }

  async findByEmail(email: string): Promise<UserResponseDto | null> {
    const model = await this.repository.findByEmail(email);
    if (!model) return null;
    return StudentFactory.create(model)
  }

  async findSessionUser(id: string) {
    const model = await this.repository.findById(id);
    return model && { ...StudentFactory.create(model), session_version: model.session_version };
  }

  async createStudent(data: StudentDto): Promise<StudentResponseDto> {
    if (data.password !== data.confirm_password) {
      throw new BadRequestException("Senhas invalidas");
    }

    const subscription = await this.getSubscriptionLimits(data.personal_id);

    if (!subscription.unlimited_students && await this.repository.countStudents(data.personal_id) >= subscription.max_students) {
      const resource = subscription.max_students === 1 ? 'aluno' : 'alunos';
      throw new BadRequestException(`Limite de ${subscription.max_students} ${resource} do plano ${subscription.name} atingido.`);
    }

    const { anamnesis, initial_measurement, ...profile } = data;
    return this.createUser({
      ...profile,
      type: USER_TYPE.STUDENT,
      ...(anamnesis && { anamnesis: prepareStudentAnamnesis(anamnesis) }),
      ...(initial_measurement && { measurements: [prepareStudentMeasurement(randomUUID(), initial_measurement)] }),
    }, true);
  }

  async getStudentAnamnesis(studentId: string, personalId: string): Promise<StudentAnamnesis | null> {
    const student = await this.repository.findStudentAnamnesis(studentId, { personal_id: personalId });
    if (!student) throw new NotFoundException('Aluno não encontrado.');
    return student.anamnesis ?? null;
  }

  async updateStudentAnamnesis(studentId: string, personalId: string, input: StudentAnamnesisInput): Promise<StudentAnamnesis> {
    const anamnesis = prepareStudentAnamnesis(input);
    if (!(await this.repository.saveStudentAnamnesis(studentId, personalId, anamnesis))) {
      throw new NotFoundException('Aluno não encontrado.');
    }
    return anamnesis;
  }

  async getOwnAnamnesis(studentId: string): Promise<StudentAnamnesis | null> {
    const student = await this.repository.findStudentAnamnesis(studentId, { show_anamnesis: true, blocked: false });
    if (!student) throw new ForbiddenException('Seu personal ainda não liberou o acesso à anamnese.');
    return student.anamnesis ?? null;
  }

  async getStudentMeasurements(studentId: string, personalId: string): Promise<StudentMeasurement[]> {
    const student = await this.repository.findStudentMeasurements(studentId, { personal_id: personalId });
    if (!student) throw new NotFoundException('Aluno não encontrado.');
    return this.sortMeasurements(student.measurements);
  }

  async getOwnMeasurements(studentId: string): Promise<StudentMeasurement[]> {
    const student = await this.repository.findStudentMeasurements(studentId, { show_measurements: true, blocked: false });
    if (!student) throw new ForbiddenException('Seu personal ainda não liberou o acesso às medidas.');
    return this.sortMeasurements(student.measurements);
  }

  async saveStudentMeasurement(studentId: string, personalId: string, measurementId: string, input: StudentMeasurementInput): Promise<StudentMeasurement> {
    const measurement = prepareStudentMeasurement(measurementId, input);
    if (!(await this.repository.saveStudentMeasurement(studentId, personalId, measurement))) {
      throw new NotFoundException('Aluno não encontrado.');
    }
    return measurement;
  }

  private sortMeasurements(history: StudentMeasurement[] = []): StudentMeasurement[] {
    return history.reverse().sort((a, b) => b.measured_on.localeCompare(a.measured_on));
  }

  async createPersonal(data: Omit<PersonalDto, 'password'> & { password?: string }, assignedByAdmin = true): Promise<UserResponseDto> {
    const plan = await this.getSelectedPlan(data.subscription_id);
    const requiresPayment = plan.price_brl > 0;
    return await this.createUser({
      ...data,
      type: USER_TYPE.PERSONAL,
      subscription_id: requiresPayment ? null : plan.id,
      pending_subscription_id: requiresPayment ? plan.id : null,
      initial_plan_assigned: assignedByAdmin && requiresPayment,
    }, assignedByAdmin);
  }

  async updateStudents(userData): Promise<StudentResponseDto> {
    const { id, password: _password, confirm_password: _confirmation, ...data } = userData;
    if (data.email) await this.checkEmailInUse(data.email, id);
    const student = await this.repository.updateStudent(id, data.personal_id, data).catch(this.rethrowDuplicateEmail);
    if (!student) throw new NotFoundException('Aluno não encontrado.');
    return StudentFactory.create(student);
  }

  async updatePersonal({ id, subscription_id, ...data }: Omit<PersonalDto, 'password'> & { id: string }): Promise<UserResponseDto> {
    await this.checkEmailInUse(data.email, id);
    return this.setPersonalPlan(id, subscription_id, data);
  }

  async selectPersonalPlan(id: string, subscriptionId: string): Promise<UserResponseDto> {
    return this.setPersonalPlan(id, subscriptionId);
  }

  async grantPersonalPlanTrial(id: string, subscriptionId: string, durationDays: number): Promise<UserResponseDto> {
    const personal = await this.repository.findById(id);
    if (personal?.type !== USER_TYPE.PERSONAL) throw new NotFoundException('Personal não encontrado.');
    if (personal.subscription_id === subscriptionId) {
      throw new ConflictException('Este plano já está ativo para o personal.');
    }
    if (personal.payment_checkout?.state === 'creating' && isCheckoutLocked(personal.payment_checkout)) {
      throw new ConflictException('O checkout está sendo preparado. Tente liberar o teste em instantes.');
    }

    const plan = await this.getSelectedPlan(subscriptionId);
    const expiresAt = new Date(Date.now() + durationDays * 24 * 60 * 60 * 1000);
    if (Number.isNaN(expiresAt.getTime())) {
      throw new BadRequestException('O prazo informado ultrapassa a data máxima suportada.');
    }
    const saved = await this.repository.updatePersonalIfUnchanged(personal, {
      subscription_trial: {
        subscription_id: plan.id,
        expires_at: expiresAt,
      },
    });
    if (!saved) throw new ConflictException('O plano foi atualizado. Recarregue a página e tente novamente.');
    return StudentFactory.create(saved);
  }

  private async setPersonalPlan(id: string, subscriptionId: string, adminUpdate?: Partial<PersonalDto>): Promise<UserResponseDto> {
    const personal = await this.repository.findById(id);
    if (personal?.type !== USER_TYPE.PERSONAL) throw new NotFoundException('Personal não encontrado.');

    const currentSelection = personal.pending_subscription_id ?? personal.subscription_id;
    if (subscriptionId === currentSelection && !adminUpdate) return StudentFactory.create(personal);

    let update = { ...adminUpdate } as Partial<PersonalDto> & {
      pending_subscription_id?: string;
      initial_plan_assigned?: boolean;
      payment_checkout?: null;
    };
    if (subscriptionId !== currentSelection) {
      if (!adminUpdate && personal.initial_plan_assigned) {
        throw new ForbiddenException('O plano do primeiro acesso foi definido pela administração.');
      }
      if (isCheckoutLocked(personal.payment_checkout)) {
        throw new ConflictException('Aguarde a confirmação, o cancelamento ou a expiração do checkout antes de trocar de plano.');
      }
      const plan = await this.getSelectedPlan(subscriptionId);
      const requiresPayment = plan.price_brl > 0 && plan.id !== personal.subscription_id;
      update = {
        ...update,
        subscription_id: requiresPayment ? personal.subscription_id ?? null : plan.id,
        pending_subscription_id: requiresPayment ? plan.id : null,
        initial_plan_assigned: Boolean(adminUpdate && requiresPayment && !personal.subscription_id),
        payment_checkout: null,
      };
    }

    const saved = await this.repository.updatePersonalIfUnchanged(personal, update).catch(this.rethrowDuplicateEmail);
    if (!saved) throw new ConflictException('O plano foi atualizado. Recarregue a página e tente novamente.');
    return StudentFactory.create(saved);
  }

  async deletePersonal(id: string): Promise<void> {
    const personal = await this.repository.findById(id);
    if (personal?.type !== USER_TYPE.PERSONAL) throw new NotFoundException('Personal não encontrado.');
    if (isCheckoutLocked(personal.payment_checkout) || !(await this.repository.deletePersonalIfUnchanged(personal))) {
      throw new ConflictException('Aguarde a conclusão do checkout antes de excluir o personal.');
    }
  }

  async getSubscriptionLimits(personalId: string): Promise<Subscription> {
    const personal = await this.findById(personalId);
    if (!personal || personal.type !== USER_TYPE.PERSONAL) {
      throw new BadRequestException('Personal não encontrado.');
    }
    const subscriptionId = activeSubscriptionId(personal);
    if (!subscriptionId) {
      throw new BadRequestException('Personal não possui plano de assinatura associado.');
    }

    const document = await this.subscriptionRepository.findById(subscriptionId);
    if (!document) {
      throw new BadRequestException('O plano associado ao personal não existe mais.');
    }
    return SubscriptionFactory.create(document);
  }

  async deleteStudent(id: string, personalId: string): Promise<void> {
    if (!(await this.repository.deleteStudent(id, personalId))) throw new NotFoundException('Aluno não encontrado.');
  }

  async changePassword(userId: string, currentHash: string, password: string): Promise<boolean> {
    const encryptedPassword = await this.encrypt.encrypt(password);
    return this.repository.updatePassword(userId, currentHash, encryptedPassword);
  }

  async issueAccessLink(id: string, type: USER_TYPE, personalId?: string) {
    if (type === USER_TYPE.STUDENT && !personalId) throw new NotFoundException('Conta ativa não encontrada.');
    const origin = process.env.FRONTEND_APP_URL || 'http://localhost:3003';
    if (!URL.canParse(origin)) throw new ServiceUnavailableException('Origem do aplicativo inválida.');
    const url = new URL('/definir-senha', origin);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost')) {
      throw new ServiceUnavailableException('O link de acesso exige HTTPS.');
    }
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 20 * 60_000);
    const hash = createHash('sha256').update(token).digest('hex');
    const issued = await this.repository.issueAccessLink(id, type, personalId, hash, expiresAt);
    if (!issued) throw new NotFoundException('Conta ativa não encontrada.');

    url.hash = `token=${token}`;
    return { url: url.href, expires_at: expiresAt };
  }

  async redeemAccessLink(token: string, password: string): Promise<boolean> {
    const hash = createHash('sha256').update(token).digest('hex');
    return this.repository.redeemAccessLink(hash, await this.encrypt.encrypt(password));
  }

  private async createUser(data, passwordChangePending: boolean): Promise<StudentResponseDto> {
    await this.checkEmailInUse(data.email);
    const userCrated = await this.repository.create({
      ...data,
      blocked: data.blocked ?? false,
      password_change_pending: passwordChangePending,
      password: await this.encrypt.encrypt(data.password ?? randomBytes(32).toString('hex')),
    }).catch(this.rethrowDuplicateEmail);
    return StudentFactory.create(userCrated);
  }

  private async getSelectedPlan(subscriptionId: string): Promise<Subscription> {
    const subscription = await this.subscriptionRepository.findById(subscriptionId);
    if (!subscription) {
      throw new BadRequestException('Plano de assinatura inválido.');
    }
    return SubscriptionFactory.create(subscription);
  }

  private async checkEmailInUse(email: string, userId?: string): Promise<void> {
    const existing = await this.findByEmail(email);
    if (existing && existing.id !== userId) {
      throw new BadRequestException('Este e-mail já está em uso.');
    }
  }

  private rethrowDuplicateEmail(error: { code?: number }): never {
    if (error.code === 11000) throw new BadRequestException('Este e-mail já está em uso.');
    throw error;
  }

}
