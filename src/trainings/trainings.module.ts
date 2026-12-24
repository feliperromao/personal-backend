import { Module } from '@nestjs/common';
import { TrainingsService } from './trainings.service';
import { UsersModule } from '@src/users/users.module';
import { TrainingSchema, Training } from '@src/@infra/models/training/mongoose/training.model';
import { MongooseModule } from '@nestjs/mongoose';
import TrainingsRepository from '@src/@infra/repository/trainings/training.repository';
import { TrainingsController } from './trainings.controller';
import { JwtService } from '@nestjs/jwt';
import { ExercisesModule } from '@src/exercises/exercises.module';

@Module({
  imports: [
    UsersModule,
    ExercisesModule,
    MongooseModule.forFeature([{ name: Training.name, schema: TrainingSchema }]),
  ],
  providers: [ TrainingsService, TrainingsRepository, JwtService],
  exports: [TrainingsRepository, TrainingsService],
  controllers: [TrainingsController]
})
export class TrainingsModule {}
