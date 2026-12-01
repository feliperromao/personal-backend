import { Module } from '@nestjs/common';
import { ExercisesService } from './exercises.service';
import { UsersModule} from '@src/users/users.module';
import { ExerciseRepository } from '@src/@infra/repository/exercise/exercise.repository';
import { MongooseModule } from '@nestjs/mongoose';
import { Exercise , ExerciseSchema} from '@src/@infra/models/exercise/mongoose/exercise.model';
import { ExercisesController } from './exercises.controller';
import { JwtService } from '@nestjs/jwt';
import { AdminExercisesController } from './admin-exercises.controller';

@Module({
  imports: [
    UsersModule,
    MongooseModule.forFeature([{ name: Exercise.name, schema: ExerciseSchema }]),
  ],
  providers: [ExercisesService, ExerciseRepository, JwtService],
  controllers: [ExercisesController, AdminExercisesController]
})
export class ExercisesModule {}
