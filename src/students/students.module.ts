import { Module } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { UsersModule } from '@src/users/users.module';
import { User, UserSchema } from '@src/@infra/models/user/mongoose/user.model';
import { Training, TrainingSchema } from '@src/@infra/models/training/mongoose/training.model';
import { TrainingProgress, TrainingProgressSchema } from '@src/@infra/models/training-progress/mongoose/training-progress.model';
import { StudentPayment, StudentPaymentSchema } from '@src/@infra/models/student-payment/mongoose/student-payment.model';
import { Session, SessionSchema } from '@src/auth/sessions/session.model';
import { StudentsController } from './students.controller';
import { StudentDeletionService } from './student-deletion.service';

@Module({
  imports: [UsersModule, MongooseModule.forFeature([
    { name: User.name, schema: UserSchema },
    { name: Training.name, schema: TrainingSchema },
    { name: TrainingProgress.name, schema: TrainingProgressSchema },
    { name: StudentPayment.name, schema: StudentPaymentSchema },
    { name: Session.name, schema: SessionSchema },
  ])],
  providers: [JwtService, StudentDeletionService],
  controllers: [StudentsController],
})
export class StudentsModule {}
