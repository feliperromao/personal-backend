import { Module } from '@nestjs/common';
import { TrainingProgressService } from './training-progress.service';
import { TrainingProgress, TrainingProgressSchema } from '@src/@infra/models/training-progress/mongoose/training-progress.model';
import { UsersModule } from '@src/users/users.module';
import { MongooseModule } from '@nestjs/mongoose';
import TrainingProgressRepository from '@src/@infra/repository/training-progress/training-progress.repository';
import { TrainingProgressController } from '@src/training-progress/training-progress.controller';
import { JwtService } from '@nestjs/jwt';
import { TrainingsModule } from '@src/trainings/trainings.module';
import { ExercisesModule } from '@src/exercises/exercises.module';

@Module({
  imports: [
    UsersModule,
    TrainingsModule,
    ExercisesModule,
    MongooseModule.forFeature([{ name: TrainingProgress.name, schema: TrainingProgressSchema }]),
  ],
  providers: [TrainingProgressService, TrainingProgressRepository, JwtService],
  controllers: [TrainingProgressController]
})
export class TrainingProgressModule {}
